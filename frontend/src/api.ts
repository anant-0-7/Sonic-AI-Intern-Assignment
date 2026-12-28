import { createContext, useContext } from 'react';
import { QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Conversation, Customer, Invoice, Org } from './types';

export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 20_000 }, mutations: { retry: false } },
});
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch('/api/' + path, {
      credentials: 'same-origin',
      method,
      signal,
      headers: {
        ...(method === 'GET' ? {} : { 'X-Acme-Action': '1' }),
        ...(!form && body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ? body : JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error('Could not reach the accounts API. Check your connection and retry.');
  }
  if (res.status === 204) return undefined as T;
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok || data === null) {
    if (res.status === 401 && path !== 'session') window.dispatchEvent(new Event('session-expired'));
    const message =
      res.status === 429
        ? 'Too many attempts. Please wait a minute.'
        : data?.error || 'The accounts API is unavailable. Check that the backend is running.';
    throw new ApiError(res.status, message);
  }
  return data as T;
}
export const resource = <T>(path: string) => ({
  queryKey: [path],
  queryFn: ({ signal }: { signal: AbortSignal }) => request<T>(path, undefined, 'GET', signal),
});
export function useResource<T>(path: string, enabled = true, interval: number | false = false) {
  return useQuery({ ...resource<T>(path), enabled, refetchInterval: interval });
}
export function useAction<T, V = void>(run: (input: V) => Promise<T>, done?: (data: T) => void) {
  return useMutation({
    mutationFn: run,
    onSuccess: async (data) => {
      await client.invalidateQueries();
      done?.(data);
    },
    onError: (e) => {
      toast.error(e.message);
      if (e instanceof ApiError && [409, 502].includes(e.status)) void client.invalidateQueries();
    },
  });
}
interface Workspace {
  org: Org;
  customers: Customer[];
  invoices: Invoice[];
  conversations: Conversation[];
}
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Workspace unavailable');
  return {
    ...value,
    live: value.org.settings.mail_mode === 'live',
    customer: (id: string | null) => value.customers.find((c) => c._id === id),
  };
}
