"use client";

import { createContext } from "react";

export const MaterialEntryContext = createContext<{
  dirty: { current: boolean };
  onSaved: (id: string, name: string) => void;
} | null>(null);
