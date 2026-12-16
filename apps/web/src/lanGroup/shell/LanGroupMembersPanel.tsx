import type { LanGroupSnapshot } from "@t3tools/contracts";
import { UsersIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { MemberMark, PresenceLabel, type LanGroupPresence } from "./memberBits";
import {
  groupAiName,
  groupAiStatus,
  memberAiName,
  memberAiStatus,
  memberName,
  profileLine,
} from "./names";

/** Each AI in the group, the group's first, with whose computer and account it runs on. */
function useGroupAis(snapshot: LanGroupSnapshot): ReadonlyArray<{
  readonly key: string;
  readonly name: string;
  readonly presence: LanGroupPresence;
  readonly host: string;
}> {
  const gt = useGT();
  const m = useMessages();
  const runsOn = (name: string) => gt("{name}'s computer · {name}'s account", { name });
  const owner = memberName(snapshot.members, snapshot.group.ownerMemberId, m);
  return [
    {
      key: "group-ai",
      name: groupAiName(m),
      presence: groupAiStatus(snapshot),
      host: runsOn(owner),
    },
    ...snapshot.members.flatMap((member) => {
      const presence = memberAiStatus(member);
      return presence === null
        ? []
        : [
            {
              key: `member-ai:${member.id}`,
              name: memberAiName(member.name, m),
              presence,
              host: runsOn(member.name),
            },
          ];
    }),
  ];
}

export function LanGroupMembersPanel({ snapshot }: { readonly snapshot: LanGroupSnapshot }) {
  const gt = useGT();
  const ais = useGroupAis(snapshot);
  const label = gt("Members", { $context: "the people and AIs in a LAN group" });
  return (
    <Popover>
      <PopoverTrigger
        aria-label={label}
        title={label}
        render={<Button size="compact" variant="ghost-muted" />}
      >
        <UsersIcon />
        <span className="hidden @lg:inline">
          <T>Members</T>
        </span>
        {snapshot.members.length}
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" aria-label={label}>
        <aside aria-label={label}>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">
            {gt("People · {count}", { count: snapshot.members.length })}
          </h3>
          <ul className="flex flex-col">
            {snapshot.members.map((member) => (
              <li key={member.id} className="flex min-h-10 items-center gap-2.5 text-sm">
                <MemberMark name={member.name} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{member.name}</span>
                  {profileLine(member) ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {profileLine(member)}
                    </span>
                  ) : null}
                </span>
                {member.id === snapshot.group.ownerMemberId ? (
                  <Badge size="sm" variant="secondary">
                    <T context="the person who hosts a LAN group">Owner</T>
                  </Badge>
                ) : null}
                <span className="ms-auto shrink-0 whitespace-nowrap">
                  <PresenceLabel presence={member.online ? "online" : "offline"} />
                </span>
              </li>
            ))}
          </ul>
          <h3 className="mt-4 mb-1 text-xs font-medium text-muted-foreground">
            {gt("AI · {count}", { count: ais.length })}
          </h3>
          <ul className="flex flex-col gap-1">
            {ais.map((ai) => (
              <li key={ai.key} className="flex flex-col">
                <div className="flex min-h-10 items-center gap-2.5 text-sm">
                  <MemberMark name={ai.name} ai />
                  <span className="min-w-0 truncate">{ai.name}</span>
                  <span className="ms-auto shrink-0 whitespace-nowrap">
                    <PresenceLabel presence={ai.presence} />
                  </span>
                </div>
                <p className="ms-9.5 -mt-1 text-xs text-muted-foreground">{ai.host}</p>
              </li>
            ))}
          </ul>
        </aside>
      </PopoverPopup>
    </Popover>
  );
}
