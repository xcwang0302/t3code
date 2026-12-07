import type {
  LanGroupCommand,
  LanGroupId,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupSnapshot,
  ProjectId,
} from "@t3tools/contracts";
import { BotIcon, CheckIcon, CopyIcon, LinkIcon, LogOutIcon, UsersIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { WorkspacePageContainer } from "../../components/WorkspacePageContainer";
import { requestConfirmDialog } from "../../confirmDialog";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { sendLanGroupCommand } from "../client/hooks";
import { toastLanGroupFailure } from "./feedback";
import { useGroupAis } from "./LanGroupMembersPanel";
import type { LanGroupSurface } from "./LanGroupView";
import { MemberMark, PresenceLabel } from "./memberBits";
import { memberName } from "./names";
import { ProjectChecklist, useLocalProjects } from "./projectBits";

const sameOrder = <A,>(a: ReadonlyArray<A>, b: ReadonlyArray<A>) =>
  a.length === b.length && a.every((value, index) => b[index] === value);

const sameMembers = (a: ReadonlyArray<LanGroupMemberId>, b: ReadonlyArray<LanGroupMemberId>) =>
  a.length === b.length && a.every((id) => b.includes(id));

function Section({
  title,
  icon,
  children,
}: {
  readonly title: string;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="flex items-center gap-2 px-4 text-base font-semibold [&_svg]:size-4 [&_svg]:text-muted-foreground">
        {icon}
        {title}
      </h2>
      <SettingsGroup>{children}</SettingsGroup>
    </section>
  );
}

function Row({
  title,
  description,
  control,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
}) {
  return (
    <div
      data-slot="settings-row"
      className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-8"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-sm font-medium">{title}</h3>
        {description ? (
          <p className="max-w-2xl text-xs leading-normal text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {control ? <div className="flex min-w-0 shrink-0 items-center gap-2">{control}</div> : null}
    </div>
  );
}

function useGroupUpdate(groupId: LanGroupId) {
  const gt = useGT();
  return (command: Extract<LanGroupCommand, { type: "group.update" }>) =>
    sendLanGroupCommand(groupId, command).catch((error: unknown) =>
      toastLanGroupFailure(gt("Could not change the group settings"), error),
    );
}

function InviteRows({ groupId, snapshot }: { groupId: LanGroupId; snapshot: LanGroupSnapshot }) {
  const gt = useGT();
  const isOwner = snapshot.me === snapshot.group.ownerMemberId;
  // invite.renew answers with the new link; the snapshot only has it on the next resubscribe.
  const [renewedUrl, setRenewedUrl] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const inviteUrl = renewedUrl ?? snapshot.inviteUrl;

  if (inviteUrl === null) {
    return (
      <Row
        title={gt("Invite link")}
        description={gt(
          "Only the group owner can share the invite link. Ask them to send it to whoever should join.",
        )}
      />
    );
  }
  const renew = async () => {
    const confirmed = await requestConfirmDialog(
      gt(
        "Make a new invite link? The current link stops working for anyone who has not joined yet.",
      ),
    );
    if (confirmed === false) return;
    setRenewing(true);
    const result = await sendLanGroupCommand(groupId, { type: "invite.renew" }).catch(
      (error: unknown) => {
        toastLanGroupFailure(gt("Could not make a new invite link"), error);
        return null;
      },
    );
    setRenewing(false);
    if (result?.inviteUrl) setRenewedUrl(result.inviteUrl);
  };
  return (
    <>
      <Row
        title={gt("Invite link")}
        description={gt(
          "People on the same network open it in a browser, or paste it into T3 Code to join. It works for 24 hours.",
        )}
        control={
          isOwner ? (
            <Button size="sm" variant="outline" disabled={renewing} onClick={() => void renew()}>
              <T context="button, replaces the group's invite link">New link</T>
            </Button>
          ) : null
        }
      />
      <div className="flex items-center gap-2 px-4 py-3">
        <Input
          aria-label={gt("Invite link")}
          className="min-w-0 flex-1"
          readOnly
          value={inviteUrl}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button size="sm" variant="outline" onClick={() => copyToClipboard(inviteUrl, undefined)}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? gt("Copied") : gt("Copy invite link")}
        </Button>
      </div>
    </>
  );
}

function MemberRows({ groupId, snapshot }: { groupId: LanGroupId; snapshot: LanGroupSnapshot }) {
  const gt = useGT();
  const isOwner = snapshot.me === snapshot.group.ownerMemberId;
  const ais = useGroupAis(snapshot);
  const remove = async (member: LanGroupMember) => {
    const confirmed = await requestConfirmDialog(
      gt("Remove {name} from the group? They lose access right away.", { name: member.name }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    await sendLanGroupCommand(groupId, { type: "member.remove", memberId: member.id }).catch(
      (error: unknown) =>
        toastLanGroupFailure(gt("Could not remove {name}", { name: member.name }), error),
    );
  };
  return (
    <>
      {snapshot.members.map((member) => (
        <div key={member.id} className="flex min-h-12 items-center gap-2.5 px-4 py-2 text-sm">
          <MemberMark name={member.name} />
          <span className="min-w-0 truncate font-medium">{member.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {member.id === snapshot.group.ownerMemberId
              ? gt("Owner", { $context: "the person who hosts a LAN group" })
              : // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- how the member joined, not an RPC client
                member.client === "browser"
                ? gt("Member, in a browser")
                : gt("Member", { $context: "someone in a LAN group" })}
          </span>
          <span className="ms-auto">
            <PresenceLabel presence={member.online ? "online" : "offline"} />
          </span>
          {isOwner && member.id !== snapshot.group.ownerMemberId ? (
            <Button
              size="xs"
              variant="ghost-destructive"
              aria-label={gt("Remove {name}", { name: member.name })}
              onClick={() => void remove(member)}
            >
              <T context="button, removes a person from a LAN group">Remove</T>
            </Button>
          ) : null}
        </div>
      ))}
      {ais.map((ai) => (
        <div key={ai.key} className="flex min-h-12 items-center gap-2.5 px-4 py-2 text-sm">
          <MemberMark name={ai.name} ai />
          <span className="min-w-0 truncate font-medium">{ai.name}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{ai.host}</span>
          <span className="ms-auto">
            <PresenceLabel presence={ai.presence} />
          </span>
        </div>
      ))}
    </>
  );
}

/**
 * The projects opened to the group AI, ticked from this computer's projects; only the owner's app
 * has them. Members pick one when they ask the group AI for work.
 */
function GroupAiProjects({
  groupId,
  snapshot,
}: {
  groupId: LanGroupId;
  snapshot: LanGroupSnapshot;
}) {
  const update = useGroupUpdate(groupId);
  const projects = useLocalProjects();
  const confirmed = snapshot.group.groupAi.projects.map((project) => project.id);
  // Ticks not yet back from the host, so a quick second tick builds on the first.
  const [pending, setPending] = useState<ReadonlyArray<ProjectId> | null>(null);
  const sendQueue = useRef<Promise<unknown>>(Promise.resolve());
  if (pending !== null && sameOrder(pending, confirmed)) setPending(null);
  const selected = pending ?? confirmed;
  return (
    <div className="px-4 pb-3">
      <ProjectChecklist
        projects={projects}
        selected={selected}
        onChange={(next) => {
          setPending(next);
          // One at a time, in the order ticked, so the host ends on the last list.
          sendQueue.current = sendQueue.current.then(() =>
            update({ type: "group.update", groupAiProjectIds: [...next] }).then((result) => {
              if (result === undefined) setPending(null);
            }),
          );
        }}
      />
    </div>
  );
}

function GroupAiRows({
  groupId,
  snapshot,
  surface,
}: {
  groupId: LanGroupId;
  snapshot: LanGroupSnapshot;
  surface: LanGroupSurface;
}) {
  const gt = useGT();
  const isOwner = snapshot.me === snapshot.group.ownerMemberId;
  const ownerName = memberName(snapshot.members, snapshot.group.ownerMemberId);
  const groupAiProjects = snapshot.group.groupAi.projects;
  const projectLabels =
    groupAiProjects.length > 0
      ? groupAiProjects.map((project) => project.label).join(", ")
      : snapshot.group.groupAi.projectLabel;
  // Ticks not yet back from the host, so a quick second tick builds on the first.
  const [pending, setPending] = useState<ReadonlyArray<LanGroupMemberId> | null>(null);
  const sendQueue = useRef<Promise<unknown>>(Promise.resolve());
  const confirmed = snapshot.group.groupAi.directCommanders;
  if (pending !== null && sameMembers(pending, confirmed)) setPending(null);
  const directCommanders = pending ?? confirmed;
  const others = snapshot.members.filter((member) => member.id !== snapshot.group.ownerMemberId);
  const commanders = [
    ownerName,
    ...others.filter((member) => directCommanders.includes(member.id)).map((member) => member.name),
  ];
  const toggle = (member: LanGroupMember, checked: boolean) => {
    const next = checked
      ? [...directCommanders.filter((id) => id !== member.id), member.id]
      : directCommanders.filter((id) => id !== member.id);
    setPending(next);
    // One at a time, in the order ticked, so the host ends on the last list.
    sendQueue.current = sendQueue.current.then(() =>
      sendLanGroupCommand(groupId, { type: "group.update", directCommanders: next }).catch(
        (error: unknown) => {
          setPending(null);
          toastLanGroupFailure(gt("Could not change the group settings"), error);
        },
      ),
    );
  };
  return (
    <>
      <Row
        title={gt("Projects", { $context: "the projects the group AI can work in" })}
        description={gt(
          "The group AI works in these projects on {name}'s computer, with {name}'s account. Whoever asks it for work picks one; the default is used otherwise.",
          { name: ownerName },
        )}
        control={
          isOwner && surface === "app" ? null : (
            <span className="text-sm">{projectLabels ?? gt("Not chosen yet")}</span>
          )
        }
      />
      {isOwner && surface === "app" ? (
        <GroupAiProjects groupId={groupId} snapshot={snapshot} />
      ) : null}
      <Row
        title={gt("Who can command the group AI directly")}
        description={
          isOwner
            ? gt("You always can. Requests from anyone unchecked wait for your approval.")
            : gt("Requests from anyone else wait for the group owner's approval.")
        }
        control={isOwner ? null : <span className="text-sm">{commanders.join(", ")}</span>}
      />
      {isOwner ? (
        <div className="flex flex-wrap gap-x-5 gap-y-2 px-4 pb-3">
          {others.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No one else has joined yet.</T>
            </p>
          ) : (
            others.map((member) => (
              <label key={member.id} className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={directCommanders.includes(member.id)}
                  onCheckedChange={(checked) => toggle(member, checked)}
                />
                {member.name}
              </label>
            ))
          )}
        </div>
      ) : null}
    </>
  );
}

/** 设置与邀请: the invite link, who is in the group, and how the group AI works. */
export function LanGroupSettingsTab({
  groupId,
  snapshot,
  surface,
  onLeave,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly surface: LanGroupSurface;
  readonly onLeave?: () => void;
}) {
  const gt = useGT();
  const isOwner = snapshot.me === snapshot.group.ownerMemberId;
  const memberCount = snapshot.members.length;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <WorkspacePageContainer className="gap-8">
        <Section title={gt("Invite people")} icon={<LinkIcon />}>
          <InviteRows groupId={groupId} snapshot={snapshot} />
        </Section>
        <Section
          title={gt("{count, plural, =1 {Members · 1 person} other {Members · {count} people}}", {
            count: memberCount,
          })}
          icon={<UsersIcon />}
        >
          <MemberRows groupId={groupId} snapshot={snapshot} />
        </Section>
        <Section title={gt("Group AI")} icon={<BotIcon />}>
          <GroupAiRows groupId={groupId} snapshot={snapshot} surface={surface} />
        </Section>
        {!isOwner && surface === "app" && onLeave ? (
          <div>
            <Button
              variant="destructive-outline"
              onClick={async () => {
                const confirmed = await requestConfirmDialog(
                  gt("Leave {group}? You need a new invite link to come back.", {
                    group: snapshot.group.name,
                  }),
                  { variant: "destructive" },
                );
                if (confirmed !== false) onLeave();
              }}
            >
              <LogOutIcon />
              <T>Leave group</T>
            </Button>
          </div>
        ) : null}
      </WorkspacePageContainer>
    </div>
  );
}
