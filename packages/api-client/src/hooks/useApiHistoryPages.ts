import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { listApiHistoryPage, type ApiHistoryCursor } from "@unfour/command-client";

export function useApiHistoryPages(workspaceId: string, search: string, enabled = true) {
  const term = search.trim();
  const [debounced, setDebounced] = useState(term);
  useEffect(() => {
    if (term === debounced) return;
    const timer = window.setTimeout(() => setDebounced(term), 180);
    return () => window.clearTimeout(timer);
  }, [debounced, term]);

  // A single inactive key while typing hides cached rows and cursors until
  // the search settles, without caching each intermediate keystroke.
  const pending = Boolean(term) && term !== debounced;
  return useInfiniteQuery({
    queryKey: ["api-history", workspaceId, "pages", pending ? null : term],
    enabled: Boolean(workspaceId) && enabled && !pending,
    networkMode: "always",
    retry: false,
    initialPageParam: null as ApiHistoryCursor | null,
    queryFn: async ({ pageParam }) => {
      const page = await listApiHistoryPage(workspaceId, { search: term, cursor: pageParam, limit: 50 });
      if (page.items.some((item) => item.workspaceId !== workspaceId)) {
        throw new Error("Unexpected API history workspace");
      }
      return page;
    },
    getNextPageParam: (page) => page.nextCursor,
    select: ({ pages }) => pages.flatMap((page) => page.items),
  });
}
