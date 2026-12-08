"use client";

import { createContext, useContext } from "react";

const HomeContext = createContext<string | null>(null);

/** Gives client components the community whose own domain served the page (see src/server/home.ts). */
export function HomeProvider({ home, children }: { home: string | null; children: React.ReactNode }) {
  return <HomeContext.Provider value={home}>{children}</HomeContext.Provider>;
}

/** null on lenigo's domain. Use with the helpers in src/lib/paths.ts. */
export function useHome() {
  return useContext(HomeContext);
}
