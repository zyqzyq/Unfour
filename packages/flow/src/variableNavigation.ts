import { createContext } from "react";
import type { FlowDefinition } from "@unfour/command-client";

export const VariableSources = createContext<{
  definition: FlowDefinition;
  selected: string | null;
  visit: (node: string, fieldId: string) => void;
} | null>(null);
