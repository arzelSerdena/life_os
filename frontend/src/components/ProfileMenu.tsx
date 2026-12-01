import { Popover } from "@heroui/react";
import { LogOut, Settings } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { initials, useAccount } from "../auth/account";
import { Badge } from "./Badge";
import { SIDEBAR_ROW } from "./Sidebar";

const MENU_ROW =
  "flex h-8 w-full items-center gap-2 rounded-(--radius-6) px-2 text-left type-body text-(--text-primary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring) [&_svg]:size-4 [&_svg]:text-(--text-secondary)";

function Avatar({ name, imageUrl }: { name: string; imageUrl: string | null }) {
  if (imageUrl) {
    return <img src={imageUrl} alt="" className="size-5 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span
      aria-hidden
      className="grid size-5 shrink-0 place-items-center rounded-full bg-brand-50 text-[10px] font-semibold text-brand-700"
    >
      {initials(name)}
    </span>
  );
}

function MenuRow({
  icon,
  children,
  onPress,
}: {
  icon: ReactNode;
  children: ReactNode;
  onPress: () => void;
}) {
  return (
    <button type="button" className={MENU_ROW} onClick={onPress}>
      {icon}
      {children}
    </button>
  );
}

/** The sidebar's foot: who is signed in and their plan; opens Settings and Sign out. */
export function ProfileMenu() {
  const account = useAccount();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const go = (action: () => void) => {
    setIsOpen(false);
    action();
  };
  return (
    <Popover isOpen={isOpen} onOpenChange={setIsOpen}>
      <Popover.Trigger
        aria-label={`Account: ${account.name}`}
        className={`${SIDEBAR_ROW} w-full text-(--sidebar-item-text)`}
      >
        <Avatar name={account.name} imageUrl={account.imageUrl} />
        <span className="min-w-0 flex-1 truncate text-left">{account.name}</span>
        <Badge tone={account.plan === "Pro" ? "brand" : "neutral"}>{account.plan}</Badge>
      </Popover.Trigger>
      <Popover.Content
        placement="top start"
        className="w-[240px] rounded-(--radius-12) border border-(--border-default) p-0"
      >
        <Popover.Dialog aria-label="Account" className="flex flex-col p-1.5 outline-none">
          <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate type-body font-medium text-(--text-primary)">
                {account.name}
              </span>
              <span className="truncate type-meta text-(--text-tertiary)">
                {account.email ?? "Signed in on this computer"}
              </span>
            </div>
            <Badge tone={account.plan === "Pro" ? "brand" : "neutral"}>{account.plan}</Badge>
          </div>
          <div className="my-1 border-t border-(--border-default)" />
          <MenuRow icon={<Settings aria-hidden />} onPress={() => go(() => navigate("/settings"))}>
            Settings
          </MenuRow>
          {account.signOut && (
            <MenuRow
              icon={<LogOut aria-hidden />}
              onPress={() => go(() => void account.signOut?.())}
            >
              Sign out
            </MenuRow>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
