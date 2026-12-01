import "server-only";
import { requiredEnv } from "~/lib/config";
import type { SqlParam } from "~/lib/sql";
// Small fetch-only adapter shared by Next and the edge worker. No Node SDK or
// persistent client carrying one request's secret into a different request.
async function request<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`https://harakumo.com/api${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${requiredEnv("HARAKUMO_API_KEY")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const error = new Error("Harakumo request failed.") as Error & {
      status: number;
    };
    error.name = "HarakumoError";
    error.status = response.status;
    throw error;
  }
  return (await response.json()) as T;
}
export function getHarakumo() {
  return {
    databases: {
      query: (id: number, sql: string, params: SqlParam[] = []) =>
        request<{ results: unknown[] }>(`/databases/${id}`, { sql, params }),
    },
    storage: {
      presign: (
        id: number,
        body: {
          key: string;
          method: "get" | "put";
          contentType?: string;
          size?: number;
          maxBytes?: number;
          expiresIn?: number;
        },
      ) => request<{ url: string; expiresAt: string }>(`/storage/${id}`, body),
      deleteObject: (id: number, key: string) =>
        request<unknown>(`/storage/${id}`, { key, method: "delete" }),
    },
    mail: {
      send: (body: {
        projectId: number;
        to: string;
        subject: string;
        text: string;
      }) => request<{ message: { status: string } }>("/mail/send", body),
    },
  };
}
