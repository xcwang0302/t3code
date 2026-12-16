import type { LanGroupId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, useLocalStorage } from "../../hooks/useLocalStorage";

// Only explicit opt-ins alert on ordinary chat. Previously muted groups stay quiet by default.
const ALL_MESSAGES_KEY = "t3code:lan-group:all-messages";
const Groups = Schema.Array(Schema.String);
const NONE: ReadonlyArray<string> = [];

export function isMentionsOnly(groupId: LanGroupId): boolean {
  return !readLocalStorageValue(ALL_MESSAGES_KEY, NONE, Groups).includes(groupId);
}

export function useMentionsOnly(groupId: LanGroupId): [boolean, (on: boolean) => void] {
  const [groups, setGroups] = useLocalStorage(ALL_MESSAGES_KEY, NONE, Groups);
  const set = (on: boolean) =>
    setGroups((current) => [...current.filter((id) => id !== groupId), ...(on ? [] : [groupId])]);
  return [!groups.includes(groupId), set];
}
