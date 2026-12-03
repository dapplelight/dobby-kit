// QA fixtures: popups that only show after an interaction. Each is its own `<item>--open` item, so
// the closed item keeps its picture. Static data only.
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@dapplelight/signet-ui/components/command"
import { EmojiPicker } from "@dapplelight/signet-ui/components/emoji-picker"
import { RichTextEditor } from "@dapplelight/signet-ui/components/rich-text-editor"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@dapplelight/signet-ui/components/sidebar"
import { MentionTextarea } from "@dapplelight/signet-ui/screens/collab-screens"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { type Fixtures, holdReady } from "./shared"

const PEOPLE = [
  { id: "u1", name: "Asha Rao", email: "asha@northwind.example" },
  { id: "u2", name: "Dev Patel", email: "dev@northwind.example" },
]
const searchPeople = async () => PEOPLE
const noop = () => {}

/**
 * Runs `open` until it returns true (its target exists), then holds the ready flag until `shows`
 * is on the page. A popup that never opens fails the shot instead of picturing it closed.
 */
function Opened({
  open,
  shows,
  children,
}: {
  open: (root: HTMLElement) => boolean
  shows: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: opens once, after mount
  useEffect(() => {
    let acted = false
    holdReady(() => {
      if (!acted && ref.current) acted = open(ref.current)
      return !!document.querySelector(shows)
    })
  }, [])
  return <div ref={ref}>{children}</div>
}

const click = (selector: string) => (root: HTMLElement) => {
  const el = root.querySelector<HTMLElement>(selector)
  el?.click()
  return !!el
}

function MentionTextareaOpen() {
  const [value, setValue] = useState("")
  return (
    <Opened
      shows='[role="listbox"] [role="option"]'
      open={(root) => {
        const box = root.querySelector("textarea")
        if (!box) return false
        box.focus()
        // React only sees a value set through the native setter.
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set
        set?.call(box, "Please check @")
        box.dispatchEvent(new Event("input", { bubbles: true }))
        return true
      }}
    >
      <div className="min-h-96 p-4">
        <MentionTextarea
          aria-label="Comment"
          value={value}
          onValueChange={setValue}
          onSearch={searchPeople}
          rows={4}
        />
      </div>
    </Opened>
  )
}

export const openStates = {
  "command--open": () => (
    <Opened shows='[role="dialog"] [role="option"]' open={() => true}>
      <CommandDialog defaultOpen shortcut={null}>
        <CommandInput aria-label="Search commands" placeholder="Type a command or search…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup heading="Suggestions">
            <CommandItem value="new-invoice">New invoice</CommandItem>
            <CommandItem value="pay-vendor">Pay a vendor</CommandItem>
            <CommandItem value="export" disabled>
              Export statement (no data yet)
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </Opened>
  ),

  "emoji-picker--open": () => (
    <Opened shows='[role="listbox"]' open={click('button[aria-label="Goal icon"]')}>
      <div className="min-h-[36rem]">
        <EmojiPicker value="🏖️" onChange={noop} label="Goal icon" />
      </div>
    </Opened>
  ),

  "rich-text-editor--open": () => (
    <Opened
      shows='[role="listbox"] [role="option"]'
      open={(root) => {
        const box = root.querySelector<HTMLElement>('[contenteditable="true"]')
        if (!box) return false
        box.focus()
        // Typing is what opens the mention list; execCommand is the one way a page can type.
        return document.execCommand("insertText", false, "@")
      }}
    >
      <div className="min-h-96">
        <RichTextEditor aria-label="Review notes" onMentionSearch={searchPeople} />
      </div>
    </Opened>
  ),

  // The drawer is the phone sidebar; at desktop width the same item shows the panel.
  "sidebar--open": () => (
    <Opened
      shows='[data-slot="sidebar"]'
      open={(root) =>
        window.matchMedia("(min-width: 768px)").matches ||
        click('[data-slot="sidebar-trigger"]')(root)
      }
    >
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Workspace</SidebarGroupLabel>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive>Overview</SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton>Invoices</SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <SidebarInset className="p-4">
          <SidebarTrigger />
        </SidebarInset>
      </SidebarProvider>
    </Opened>
  ),

  "collab-screens/mention-textarea--open": () => <MentionTextareaOpen />,
} satisfies Fixtures
