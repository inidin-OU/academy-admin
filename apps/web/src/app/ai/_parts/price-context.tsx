/** Shares the provider list-price context and the names of reasoning efforts. */
"use client";

import type { Effort } from "@/lib/ai";
import { createContext } from "react";
import { tk } from "./common";

/** Localised name of an AI reasoning effort setting. */
export const effortName = (e: Effort) => tk(`ai.efforts.${e}`);

/** The price sync's list prices by model name, for the notes under entered prices. */
export const ListPrices = createContext<Map<string, { input: number; output: number }>>(new Map());
