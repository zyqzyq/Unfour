import { useMemo } from "react";
import type { RegisterLeaveGuard, WorkspaceLeaveItem } from "@unfour/workspace-core";

type Guard = Parameters<RegisterLeaveGuard>[0];
type Module = "api" | "ssh" | "database" | "flow";
export type LeaveItem = WorkspaceLeaveItem & { module: Module | "variables" };

export function sameItem(left: LeaveItem, right: LeaveItem) {
  return left.module === right.module && left.workspaceId === right.workspaceId &&
    left.id === right.id && left.label === right.label && left.running === right.running &&
    left.exclusive === right.exclusive;
}

/** Each item in the original prompt may authorize at most one discard. */
export function canDiscard(previous: LeaveItem[], current: LeaveItem[]) {
  const remaining = previous.filter((item) => !item.busy);
  return current.every((item) => {
    if (item.busy) return false;
    const index = remaining.findIndex((before) => sameItem(item, before));
    if (index < 0) return false;
    remaining.splice(index, 1);
    return true;
  });
}

/** Editors own the checks. Read them at the time of a leave, including hidden mounts. */
export function useLeaveGuards() {
  return useMemo(() => {
    const guards = new Map<Guard, Module>();
    const register = (module: Module): RegisterLeaveGuard => (guard) => {
      guards.set(guard, module);
      return () => { guards.delete(guard); };
    };
    return {
      api: register("api"),
      flow: register("flow"),
      ssh: register("ssh"),
      database: register("database"),
      collect(reason: Parameters<Guard>[0]) {
        const items: LeaveItem[] = [];
        for (const [guard, module] of guards) {
          for (const item of guard(reason)) items.push({ ...item, module });
        }
        return items;
      },
    };
  }, []);
}
