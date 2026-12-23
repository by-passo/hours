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

type HeaderProps = PerspectiveProps & { title: string; description: string; children?: JSXChildren };

// Callers keep this component keyed so workspace refreshes do not remount an
// open picker or discard its search and keyboard focus.
export const PerspectiveHeader = component$(
  ({ w, perspective, changePerspective$, addClient$, addProject$, title, description }: HeaderProps) => {
    const current = perspective.value;
    const scrolled = useSignal(false);
    useVisibleTask$(({ cleanup }) => {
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
    const allClients: Choice = { id: "", label: "All clients", hint: "Includes personal projects" };
    const allProjects: Choice = { id: "", label: "All projects" };
    const clients = [allClients, ...clientChoices(w)];
    const projects = [allProjects, ...projectChoices(w, current.client)];
    const match = (choices: Choice[], query: string) => {
      const term = query.trim().toLocaleLowerCase();
      return choices.filter(({ label, detail }) => `${label} ${detail ?? ""}`.toLocaleLowerCase().includes(term));
    };
    return (
      <header class="perspective-header" data-scrolled={String(scrolled.value)}>
        <div class="perspective-title">
          <h1>{title}</h1>
          <div class="perspective-description">
            <p>{description}</p>
          </div>
        </div>
        <div class="perspective-controls" role="group" aria-label="Client and project perspective">
          <SearchPicker
            compact
            icon={Users}
            label="Filter by client"
            list="Clients"
            placeholder="Search clients"
            selected={clients.find((choice) => choice.id === current.client) ?? allClients}
            matches={(query) => match(clients, query)}
            change$={(client) => changePerspective$(chooseClient(perspective.value, client))}
            addLabel="Add client"
            add$={addClient$}
          />
          <span class="perspective-divider" aria-hidden="true" />
          <SearchPicker
            compact
            icon={Folder}
            label="Filter by project"
            list="Projects"
            placeholder="Search projects"
            selected={projects.find((choice) => choice.id === current.project) ?? allProjects}
            matches={(query) => match(projects, query)}
            change$={(project) => changePerspective$(chooseProject(w, perspective.value, project))}
            addLabel="Add project"
            add$={addProject$}
          />
        </div>
        <div class="perspective-actions">
          <Slot />
        </div>
      </header>
    );
  }
);
