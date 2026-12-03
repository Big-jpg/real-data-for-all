"use client";

import { useEffect, useState } from "react";
import type { ZodType } from "zod";

export function useAnalytics<T>(path: string | null, schema: ZodType<T>) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data: T | null }>();
  const key = path === null ? null : `${revision}:${path}`;
  useEffect(() => {
    if (path === null || key === null) return;
    const controller = new AbortController();
    async function load(url: string, requestKey: string) {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("Analytics request failed");
        const data = schema.parse(await response.json());
        if (!controller.signal.aborted) setResult({ key: requestKey, data });
      } catch {
        if (!controller.signal.aborted) setResult({ key: requestKey, data: null });
      }
    }
    void load(path, key);
    return () => controller.abort();
  }, [path, key, schema]);

  const current = key !== null && result?.key === key ? result : undefined;
  return {
    data: current?.data ?? null,
    loading: key !== null && current === undefined,
    failed: current?.data === null,
    retry: () => setRevision(value => value + 1),
  };
}
