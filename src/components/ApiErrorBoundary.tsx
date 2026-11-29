import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, WifiOff, X } from 'lucide-react';
import { getApiUrl } from '../utils/staticFallbackStore';

export type ApiIssueKind = '404' | 'auth' | 'runtime';

export interface ApiIssueRecord {
  kind: ApiIssueKind;
  status: number;
  endpoint: string;
  method: string;
  message: string;
  timestamp: number;
}

type ReconnectHandler = () => Promise<boolean>;

let activeReconnectHandler: ReconnectHandler | null = null;
const issueListeners = new Set<(issue: ApiIssueRecord) => void>();

export function registerApiReconnectHandler(handler: ReconnectHandler | null): () => void {
  activeReconnectHandler = handler;
  return () => {
    if (activeReconnectHandler === handler) {
      activeReconnectHandler = null;
    }
  };
}

export function reportApiIssue(issue: ApiIssueRecord): void {
  if (issue.kind === '404') {
    console.error('[ApiErrorBoundary] API 404 Not Found:', {
      endpoint: issue.endpoint,
      method: issue.method,
      status: issue.status,
      message: issue.message,
      timestamp: new Date(issue.timestamp).toISOString(),
    });
  } else if (issue.kind === 'auth') {
    console.error('[ApiErrorBoundary] API Authentication Failure:', {
      endpoint: issue.endpoint,
      method: issue.method,
      status: issue.status,
      message: issue.message,
      timestamp: new Date(issue.timestamp).toISOString(),
    });
  }
  issueListeners.forEach((listener) => listener(issue));
}

function extractApiPathname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.pathname.startsWith('/api')) {
      return parsed.pathname;
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiFetch(pathOrUrl: string, init?: RequestInit): Promise<Response> {
  const resolvedUrl =
    pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
      ? pathOrUrl
      : getApiUrl(pathOrUrl);
  const apiPath = extractApiPathname(resolvedUrl);
  const method = (init?.method || 'GET').toUpperCase();

  const res = await window.fetch(resolvedUrl, init);

  if (apiPath && (res.status === 404 || res.status === 401 || res.status === 403)) {
    let detail = `HTTP ${res.status}`;
    try {
      const cloned = res.clone();
      const text = await cloned.text();
      if (text) {
        try {
          const json = JSON.parse(text) as {
            error?: string | { message?: string; code?: string };
            message?: string;
          };
          if (typeof json.error === 'string' && json.error) {
            detail = json.error;
          } else if (json.error && typeof json.error === 'object') {
            detail = json.error.message || json.error.code || detail;
          } else if (typeof json.message === 'string' && json.message) {
            detail = json.message;
          }
        } catch {
          detail = text.slice(0, 120);
        }
      }
    } catch {
      // ignore clone errors
    }

    reportApiIssue({
      kind: res.status === 404 ? '404' : 'auth',
      status: res.status,
      endpoint: apiPath,
      method,
      message: detail,
      timestamp: Date.now(),
    });
  }

  return res;
}

interface ApiErrorBoundaryProps {
  children: React.ReactNode;
}

interface ApiErrorBoundaryState {
  hasFatalError: boolean;
  fatalMessage: string;
  detected404: ApiIssueRecord | null;
  isReconnecting: boolean;
  reconnectStatus: string | null;
}

export class ApiErrorBoundary extends React.Component<
  ApiErrorBoundaryProps,
  ApiErrorBoundaryState
> {
  private unsubscribeIssueListener: (() => void) | null = null;

  constructor(props: ApiErrorBoundaryProps) {
    super(props);
    this.state = {
      hasFatalError: false,
      fatalMessage: '',
      detected404: null,
      isReconnecting: false,
      reconnectStatus: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ApiErrorBoundaryState> {
    const rawMsg = error?.message || 'An unexpected API or authentication error occurred.';
    let readable = rawMsg;
    let is404 = rawMsg.includes('404') || rawMsg.toLowerCase().includes('not found');
    let isAuth =
      rawMsg.includes('401') ||
      rawMsg.includes('403') ||
      rawMsg.toLowerCase().includes('unauthorized') ||
      rawMsg.toLowerCase().includes('auth');

    try {
      const parsed = JSON.parse(rawMsg) as {
        error?: string;
        status?: number;
        path?: string;
      };
      if (parsed && typeof parsed === 'object') {
        if (parsed.status === 404) is404 = true;
        if (parsed.status === 401 || parsed.status === 403) isAuth = true;
        if (parsed.error) {
          readable = parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
        }
      }
    } catch {
      // plain string error
    }

    return {
      hasFatalError: true,
      fatalMessage: readable,
      detected404: is404
        ? {
            kind: '404',
            status: 404,
            endpoint: '/api',
            method: 'REQUEST',
            message: readable,
            timestamp: Date.now(),
          }
        : isAuth
        ? {
            kind: 'auth',
            status: 401,
            endpoint: '/api/auth',
            method: 'AUTH',
            message: readable,
            timestamp: Date.now(),
          }
        : null,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ApiErrorBoundary] Uncaught API/Auth Component Error:', {
      message: error?.message,
      stack: error?.stack,
      componentStack: info?.componentStack,
    });
  }

  componentDidMount(): void {
    const onIssue = (issue: ApiIssueRecord) => {
      if (issue.kind === '404' && issue.message !== 'NO_ACCOUNT') {
        this.setState({
          detected404: issue,
          reconnectStatus: null,
        });
      }
    };
    issueListeners.add(onIssue);
    this.unsubscribeIssueListener = () => {
      issueListeners.delete(onIssue);
    };
  }

  componentWillUnmount(): void {
    if (this.unsubscribeIssueListener) {
      this.unsubscribeIssueListener();
      this.unsubscribeIssueListener = null;
    }
  }

  handleReconnect = async () => {
    if (this.state.isReconnecting) return;
    this.setState({ isReconnecting: true, reconnectStatus: null });

    try {
      const healthRes = await apiFetch(`/api/health?_t=${Date.now()}`, {
        cache: 'no-store',
      });

      if (!healthRes.ok) {
        this.setState({
          isReconnecting: false,
          reconnectStatus: `Backend returned HTTP ${healthRes.status}. Please retry in a moment.`,
        });
        return;
      }

      let synced = false;
      if (activeReconnectHandler) {
        synced = await activeReconnectHandler();
      } else {
        const rawUser = localStorage.getItem('muna_current_user');
        if (rawUser) {
          const parsedUser = JSON.parse(rawUser);
          const sessionToken = localStorage.getItem('muna_session_token') || '';
          const balanceToken = localStorage.getItem('muna_balance_token') || '';
          const syncRes = await apiFetch('/api/auth/sync-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user: parsedUser,
              sessionToken,
              balanceToken,
              restoreIfColdStart: true,
            }),
          });
          if (syncRes.ok) {
            const body = (await syncRes.json().catch(() => null)) as {
              sessionToken?: string;
              balanceToken?: string;
            } | null;
            if (body?.sessionToken) {
              localStorage.setItem('muna_session_token', String(body.sessionToken));
            }
            if (body?.balanceToken) {
              localStorage.setItem('muna_balance_token', String(body.balanceToken));
            }
            synced = true;
          }
        } else {
          synced = true;
        }
      }

      if (synced || !localStorage.getItem('muna_current_user')) {
        this.setState({
          hasFatalError: false,
          fatalMessage: '',
          detected404: null,
          isReconnecting: false,
          reconnectStatus: null,
        });
      } else {
        this.setState({
          isReconnecting: false,
          reconnectStatus: 'Session token could not be verified. Please Sign In again.',
        });
      }
    } catch (err) {
      console.error('[ApiErrorBoundary] Reconnect failed:', err);
      this.setState({
        isReconnecting: false,
        reconnectStatus: 'Could not reach server to re-sync session token.',
      });
    }
  };

  render() {
    const { hasFatalError, fatalMessage, detected404, isReconnecting, reconnectStatus } =
      this.state;

    if (hasFatalError) {
      return (
        <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-black tracking-wide">Connection or Session Interrupted</h2>
            <p className="text-xs text-slate-300 leading-relaxed break-words">{fatalMessage}</p>
            {reconnectStatus && (
              <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
                {reconnectStatus}
              </p>
            )}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={this.handleReconnect}
                disabled={isReconnecting}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 font-bold text-xs text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${isReconnecting ? 'animate-spin' : ''}`} />
                <span>
                  {isReconnecting ? 'Re-Syncing Session Token...' : 'Reconnect & Re-Sync Session'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-xs text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reload Game</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <>
        {this.props.children}
        {detected404 && (
          <div
            role="alert"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-1.5rem)] max-w-md bg-slate-900/95 backdrop-blur-md border border-amber-500/50 text-white rounded-2xl p-3.5 shadow-2xl animate-fade-up"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                <WifiOff className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-extrabold text-amber-300">
                  API Route 404 Detected ({detected404.endpoint})
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                  Reconnect to re-sync your session token with the server.
                </p>
                {reconnectStatus && (
                  <p className="text-[11px] text-rose-300 mt-1 font-medium">{reconnectStatus}</p>
                )}
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={this.handleReconnect}
                    disabled={isReconnecting}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-extrabold text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isReconnecting ? 'animate-spin' : ''}`} />
                    <span>{isReconnecting ? 'Re-Syncing...' : 'Reconnect Session'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      this.setState({ detected404: null, reconnectStatus: null })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  this.setState({ detected404: null, reconnectStatus: null })
                }
                aria-label="Close reconnect prompt"
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </>
    );
  }
}
