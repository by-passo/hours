import { component$, Slot, useSignal, useVisibleTask$, type JSXChildren, type Signal } from "@qwik.dev/core";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { Folder, Users } from "../../../packages/ui/icon.tsx";
import { SearchPicker, type Choice } from "../../../packages/ui/search-picker.tsx";
import { clientChoices, chooseClient, chooseProject, projectChoices, type Perspective } from "./perspective.ts";
import "./perspective-header.css";

export type PerspectiveProps = {
  w: Workspace;
  perspective: Signal<Perspective>;
  changePerspective$: (value: Perspective) => void;
  addClient$: () => void;
  addProject$: () => void;
};

type HeaderProps = {
  title: string;
  description?: string;
  children?: JSXChildren;
  pinned?: boolean;
};

export const WorkspaceHeader = component$(({ title, description, pinned }: HeaderProps) => {
  const scrolled = useSignal(false);
  useVisibleTask$(({ cleanup }) => {
    // Split views scroll inside their panes; the header already sits above them.
    if (pinned) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => (scrolled.value = window.scrollY > 1));
    };
    window.addEventListener("scroll", update, { passive: true });
    update();
    cleanup(() => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    });
  });
  return (
    <header class="perspective-header" data-scrolled={String(scrolled.value)} data-pinned={pinned}>
      <div class="perspective-title">
        <h1>{title}</h1>
        {description && (
          <div class="perspective-description">
            <p>{description}</p>
          </div>
        )}
      </div>
      <Slot name="controls" />
      <div class="perspective-actions">
        <Slot />
      </div>
    </header>
  );
});

type ControlsProps = {
  current: Perspective;
  clients: Choice[];
  projects: Choice[];
  client$: (id: string) => void;
  project$: (id: string) => void;
  addClient$?: () => void;
  addProject$?: () => void;
};

// The workspace can show all clients and create records. An invoice must
// always have one billing client, and its project selection belongs to the draft.
export const PerspectiveControls = component$(
  ({ current, clients, projects, client$, project$, addClient$, addProject$ }: ControlsProps) => {
    const allProjects = { id: "", label: "All projects" };
    const choices = projects.length === 1 && !addProject$ ? projects : [allProjects, ...projects];
    const match = (choices: Choice[], query: string) => {
      const term = query.trim().toLocaleLowerCase();
      return choices.filter(({ label, detail }) => `${label} ${detail ?? ""}`.toLocaleLowerCase().includes(term));
    };
    return (
      <div class="perspective-controls" role="group" aria-label="Client and project perspective">
        <SearchPicker
          key="client"
          compact
          disabled={!addClient$ && clients.length <= 1}
          icon={Users}
          label="Filter by client"
          list="Clients"
          placeholder="Search clients"
          selected={clients.find((choice) => choice.id === current.client) ?? clients[0]}
          matches={(query) => match(clients, query)}
          change$={(id) => {
            if (id !== current.client) client$(id);
          }}
          addLabel="Add client"
          add$={addClient$}
        />
        <span class="perspective-divider" aria-hidden="true" />
        <SearchPicker
          key="project"
          compact
          disabled={!addProject$ && choices.length <= 1}
          icon={Folder}
          label="Filter by project"
          list="Projects"
          placeholder="Search projects"
          selected={choices.find((choice) => choice.id === current.project) ?? choices[0]}
          matches={(query) => match(choices, query)}
          change$={(id) => {
            if (id !== current.project) project$(id);
          }}
          addLabel="Add project"
          add$={addProject$}
        />
      </div>
    );
  }
);

// Callers keep this component keyed so workspace refreshes do not remount an
// open picker or discard its search and keyboard focus.
export const PerspectiveHeader = component$(
  ({
    w,
    perspective,
    changePerspective$,
    addClient$,
    addProject$,
    title,
    description
  }: PerspectiveProps & HeaderProps) => {
    const allClients: Choice = { id: "", label: "All clients", hint: "Includes personal projects" };
    return (
      <WorkspaceHeader title={title} description={description}>
        <PerspectiveControls
          key="filters"
          q:slot="controls"
          current={perspective.value}
          clients={[allClients, ...clientChoices(w)]}
          projects={projectChoices(w, perspective.value.client)}
          client$={(client) => changePerspective$(chooseClient(perspective.value, client))}
          project$={(project) => changePerspective$(chooseProject(w, perspective.value, project))}
          addClient$={addClient$}
          addProject$={addProject$}
        />
        <Slot />
      </WorkspaceHeader>
    );
  }
);
