import { useCallback, useEffect, useState } from 'react';
import type { ApprovalRequest } from '../../shared/connectors';
import { api } from '../api';
/** Same authenticated polling model as workspace/activity; no browser-owned execution. */
export function useApprovalRequests(path = '/approvals') {
  const [requests, setRequests] = useState<ApprovalRequest[]>([]),
    [error, setError] = useState('');
  const refresh = useCallback(async () => {
    const data = await api<ApprovalRequest[] | ApprovalRequest>(path);
    setRequests(Array.isArray(data) ? data : [data]);
    setError('');
  }, [path]);
  useEffect(() => {
    let stopped = false,
      busy = false;
    const controller = new AbortController();
    setRequests([]);
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const data = await api<ApprovalRequest[] | ApprovalRequest>(
          path,
          'GET',
          undefined,
          controller.signal,
        );
        if (!stopped) {
          setRequests(Array.isArray(data) ? data : [data]);
          setError('');
        }
      } catch (e) {
        if (!stopped)
          setError(e instanceof Error ? e.message : 'Request failed.');
      } finally {
        busy = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    const visible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [path]);
  return { requests, error, refresh };
}
