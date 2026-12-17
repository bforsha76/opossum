"use client";

import { createContext } from "react";

export const MaterialEntryContext = createContext<{
  workspaceId: string;
  dirty: { current: boolean };
  onSaved: (id: string, name: string) => void;
} | null>(null);
