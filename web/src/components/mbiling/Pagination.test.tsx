// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { Pagination, usePagination } from "./Pagination";

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Liste({ n }: { n: number }) {
  const etat = usePagination(Array.from({ length: n }, (_, i) => `t${i + 1}`), 5);
  return (
    <div>
      <ul>
        {etat.visibles.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <Pagination etat={etat} libelle="Pages" />
    </div>
  );
}

const items = () => [...conteneur.querySelectorAll("li")].map((li) => li.textContent);
const bouton = (texte: string) => [...conteneur.querySelectorAll("button")].find((b) => b.textContent?.includes(texte))!;

beforeEach(() => {
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  root = createRoot(conteneur);
});

afterEach(() => {
  act(() => root.unmount());
  conteneur.remove();
});

it("cache la pagination quand tout tient sur une page", () => {
  act(() => root.render(<Liste n={4} />));
  expect(items()).toEqual(["t1", "t2", "t3", "t4"]);
  expect(conteneur.querySelector("nav")).toBeNull();
});

it("passe d'une page à l'autre", () => {
  act(() => root.render(<Liste n={12} />));
  expect(items()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
  expect(conteneur.textContent).toContain("Page 1 / 3");
  expect(bouton("Précédent").disabled).toBe(true);
  act(() => bouton("Suivant").click());
  act(() => bouton("Suivant").click());
  expect(items()).toEqual(["t11", "t12"]);
  expect(conteneur.textContent).toContain("Page 3 / 3");
  expect(bouton("Suivant").disabled).toBe(true);
});

it("revient dans les bornes quand la liste rétrécit", () => {
  act(() => root.render(<Liste n={12} />));
  act(() => bouton("Suivant").click());
  act(() => bouton("Suivant").click());
  act(() => root.render(<Liste n={6} />));
  expect(items()).toEqual(["t6"]);
  expect(conteneur.textContent).toContain("Page 2 / 2");
});
