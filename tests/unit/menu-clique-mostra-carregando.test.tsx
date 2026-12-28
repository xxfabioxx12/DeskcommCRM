/**
 * DC-20261228-01: clicar no menu deixava a tela parada até o servidor responder.
 * O item clicado precisa mostrar o carregando na hora (`useLinkStatus`).
 *
 * O dublê do `next/link` só imita o contrato do Next: o `useLinkStatus` de dentro
 * do link clicado passa a devolver `pending`.
 */
import { createContext, useContext, useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { Sidebar } from "@/components/shell/Sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

vi.mock("next/link", () => {
  const Pendente = createContext(false);
  return {
    useLinkStatus: () => ({ pending: useContext(Pendente) }),
    default: function Link({ href, prefetch: _p, onClick, children, ...resto }: ComponentProps<"a"> & { prefetch?: boolean }) {
      const [pendente, setPendente] = useState(false);
      return (
        <a
          href={href}
          {...resto}
          onClick={(e) => {
            e.preventDefault();
            setPendente(true);
            onClick?.(e);
          }}
        >
          <Pendente.Provider value={pendente}>{children}</Pendente.Provider>
        </a>
      );
    },
  };
});

const authRef: { user: Pick<AuthUser, "is_platform_admin">; activeOrg: ActiveOrg | null } = {
  user: { is_platform_admin: false },
  activeOrg: null,
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => authRef,
  usePermission: () => false,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn() }),
  usePathname: () => "/app/inbox",
}));
vi.mock("@/components/connections/ConnectionHealthDot", () => ({
  ConnectionHealthDot: () => null,
}));
// Os contadores leem pelo React Query; aqui não há provider, e o NÚMERO não é
// o objeto destes casos (mora em contador-de-casos/contador-da-fila.test.tsx).
// O dublê desenha um marcador vazio: o que se mede aqui é ONDE o Sidebar o põe.
vi.mock("@/components/shell/ContadorDeCasos", () => ({
  ContadorDeCasos: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-casos" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDaFila", () => ({
  ContadorDaFila: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-fila" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDeTarefas", () => ({
  ContadorDeTarefas: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-tarefas" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({
  toggleSidebar: vi.fn(),
}));
// Busca a versão via react-query; sem QueryClientProvider ele lança, e o
// rodapé de versão não é o que estes testes examinam.
vi.mock("@/components/shell/VersionFooter", () => ({
  VersionFooter: () => null,
}));

afterEach(cleanup);

describe("menu lateral com o servidor lento", () => {
  it.each([false, true])("o item clicado mostra o carregando na hora (recolhido: %s)", (recolhido) => {
    authRef.activeOrg = { orgId: "org-1", name: "Org", role: "admin" };
    const { container } = render(<Sidebar collapsed={recolhido} />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    const item = container.querySelector<HTMLAnchorElement>('nav a[href="/app/contacts"]')!;

    fireEvent.click(item);

    expect(within(item).getByRole("progressbar", { name: "Carregando…" })).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(item).toHaveClass("relative");
  });
});
