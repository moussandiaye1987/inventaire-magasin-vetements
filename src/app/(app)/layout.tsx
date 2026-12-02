import Link from "next/link";
import { requireMember } from "@/lib/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile, store } = await requireMember();
  const manager = profile.role === "manager";
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/inventaire" className="brand">{store.name}</Link>
          <nav className="nav" aria-label="Navigation principale">
            <Link href="/inventaire">Comptage</Link>
            <Link href="/stock">Stock</Link>
            {manager && (
              <>
                <Link href="/responsable/inventaires">Inventaires</Link>
                <Link href="/responsable/articles">Articles</Link>
                <Link href="/responsable/zones">Zones</Link>
                <Link href="/responsable/equipe">Équipe</Link>
              </>
            )}
          </nav>
          <form action="/deconnexion" method="post">
            <button className="secondary" type="submit" title={profile.full_name}>Déconnexion</button>
          </form>
        </div>
      </header>
      <main className="container">{children}</main>
    </>
  );
}
