import { createContext, useContext } from "react";
import type { AgentFocus } from "../lib/agent-focus.ts";

/** What the assistant is changing right now (null when it isn't), so a view can follow it (the Website preview opens that page). */
export const AgentFocusContext = createContext<AgentFocus | null>(null);
export const useAgentFocus = () => useContext(AgentFocusContext);
