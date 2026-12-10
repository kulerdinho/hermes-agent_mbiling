/* Site public Mbiling : thème clair/sombre, menu, apparitions, démonstrations animées, et données
   réglées dans Management (plans et prix, téléchargements, contact), lues sur /site/donnees.json.
   Aucune valeur commerciale n'est écrite ici : sans données, les zones concernées le disent. */
(() => {
  "use strict";
  const racine = document.documentElement;
  const CLE_THEME = "mbiling-site-theme";

  /* ---------- Thème ---------- */
  function appliquerTheme(theme) {
    if (theme === "clair") racine.setAttribute("data-theme", "clair");
    else racine.removeAttribute("data-theme");
  }
  appliquerTheme(localStorage.getItem(CLE_THEME));
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-basculer-theme]");
    if (!b) return;
    const clair = racine.getAttribute("data-theme") !== "clair";
    appliquerTheme(clair ? "clair" : "sombre");
    localStorage.setItem(CLE_THEME, clair ? "clair" : "sombre");
  });

  /* ---------- En-tête et menu mobile ---------- */
  const entete = document.querySelector(".entete");
  const surDefilement = () => entete && entete.classList.toggle("defile", window.scrollY > 8);
  window.addEventListener("scroll", surDefilement, { passive: true });
  surDefilement();
  const nav = document.querySelector(".nav");
  document.querySelector(".menu-mobile")?.addEventListener("click", (e) => {
    const ouvert = nav.classList.toggle("ouvert");
    e.currentTarget.setAttribute("aria-expanded", String(ouvert));
  });
  nav?.addEventListener("click", (e) => { if (e.target.closest("a")) nav.classList.remove("ouvert"); });

  /* ---------- Apparition au défilement ---------- */
  const elements = document.querySelectorAll(".apparait");
  if ("IntersectionObserver" in window) {
    const obs = new IntersectionObserver((entrees) => {
      for (const en of entrees) if (en.isIntersecting) { en.target.classList.add("visible"); obs.unobserve(en.target); }
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    elements.forEach((el) => obs.observe(el));
  } else {
    elements.forEach((el) => el.classList.add("visible"));
  }

  /* Halo doré qui suit la souris sur les cartes. */
  document.addEventListener("pointermove", (e) => {
    const carte = e.target.closest?.(".carte");
    if (!carte) return;
    const r = carte.getBoundingClientRect();
    carte.style.setProperty("--x", `${e.clientX - r.left}px`);
    carte.style.setProperty("--y", `${e.clientY - r.top}px`);
  });

  /* ---------- Icônes (traits simples, sans marque tierce) ---------- */
  const ICONES = {
    message: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    recherche: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    ecran: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    main: '<path d="M12 3v7"/><path d="M5 12a7 7 0 0 0 14 0V9"/><path d="M9 6v5M15 6v5"/>',
    coche: '<path d="m5 12 4.5 4.5L19 7"/>',
    horloge: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    fichier: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>',
    cerveau: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 3 5 3 3 0 0 0 5 1V5a3 3 0 0 0-3-1Z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-3 5 3 3 0 0 1-5 1"/>',
  };
  const icone = (nom) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[nom] || ""}</svg>`;

  /* ---------- Démonstration : Centre de contrôle ---------- */
  const fil = document.getElementById("demo-fil");
  if (fil) {
    const scenario = [
      { ico: "message", t: "Nouvelle demande sur Telegram", d: "« Prépare un devis pour la société Kéla, 40 heures »" },
      { ico: "cerveau", t: "Assistant reprend vos tarifs habituels", d: "Mémoire · conversation du 3 décembre" },
      { ico: "recherche", t: "Recherche web : coordonnées de Kéla SARL", d: "3 sources consultées" },
      { ico: "ecran", t: "Mains · PC-BUREAU", d: "Création de Devis-Kela.xlsx dans Documents" },
      { ico: "main", t: "Accord demandé : envoyer le devis par email", d: "En attente de votre réponse", approbation: true },
      { ico: "coche", t: "Devis envoyé à Kéla SARL", d: "Copie déposée dans le dossier Clients", fini: true },
      { ico: "horloge", t: "Relance planifiée", d: "Vendredi à 9 h, si aucune réponse" },
    ];
    const compteurs = { travail: document.getElementById("c-travail"), attente: document.getElementById("c-attente"), faits: document.getElementById("c-faits") };
    let i = 0;
    let faits = 12;
    const reduit = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pas = () => {
      const e = scenario[i % scenario.length];
      const el = document.createElement("div");
      el.className = "evenement" + (e.approbation ? " approbation" : "") + (e.fini ? " fini" : "");
      el.innerHTML = `<span class="ico">${icone(e.ico)}</span><div><p>${e.t}</p><small>${e.d}</small>${
        e.approbation ? '<div class="choix"><span>Autoriser</span><span>Refuser</span></div>' : ""}</div>`;
      fil.appendChild(el);
      while (fil.querySelectorAll(".evenement").length > 4) fil.querySelector(".evenement").remove();
      if (compteurs.attente) compteurs.attente.textContent = e.approbation ? "1" : "0";
      if (e.fini && compteurs.faits) compteurs.faits.textContent = String(++faits);
      i += 1;
      if (!reduit) setTimeout(pas, e.approbation ? 3200 : 2100);
    };
    if (reduit) { for (let k = 0; k < 4; k += 1) pas(); } else pas();
  }

  /* ---------- Démonstration : terminal des Mains ---------- */
  const term = document.getElementById("demo-terminal");
  if (term) {
    const lignes = [
      ['<span class="gris"># L\'agent travaille sur votre PC, à travers les Mains</span>', 500],
      ['<span class="ord">mbiling</span> <span class="gris">›</span> Range les factures de novembre par client', 900],
      ['<span class="bleu">→</span> Lecture de C:\\Users\\vous\\Téléchargements (38 fichiers)', 700],
      ['<span class="bleu">→</span> 14 factures reconnues, 5 clients', 700],
      ['<span class="bleu">→</span> Création de Factures\\2026-11\\Kéla, Sanga, Ondo…', 800],
      ['<span class="ord">?</span> Déplacer 14 fichiers ? <span class="vert">[Autorisé]</span>', 1100],
      ['<span class="vert">✓</span> 14 fichiers rangés · récapitulatif.xlsx créé', 900],
      ['<span class="vert">✓</span> Tâche terminée en 41 s', 2600],
    ];
    const reduit = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let n = 0;
    const ecrire = () => {
      if (n === lignes.length) { n = 0; }
      const html = lignes.slice(0, n + 1).map((l) => l[0]).join("\n");
      term.innerHTML = html + ' <span class="curseur"></span>';
      const attente = lignes[n][1];
      n += 1;
      if (!reduit) setTimeout(ecrire, n === lignes.length ? attente + 1500 : attente);
    };
    if (reduit) { n = lignes.length - 1; ecrire(); } else {
      const o = new IntersectionObserver((en) => { if (en[0].isIntersecting) { ecrire(); o.disconnect(); } });
      o.observe(term);
    }
  }

  /* ---------- Copier une commande ---------- */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copier]");
    if (!b) return;
    const texte = document.querySelector(b.getAttribute("data-copier"))?.textContent || "";
    try { await navigator.clipboard.writeText(texte); b.textContent = "Copié"; setTimeout(() => { b.textContent = "Copier"; }, 1800); } catch { /* rien */ }
  });

  /* ---------- Données de Management ---------- */
  const echapper = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const nombre = (n) => new Intl.NumberFormat("fr-FR").format(n);

  function prixHtml(plan) {
    const c = plan.commercial || {};
    if (c.prix === null || c.prix === undefined || c.prix === "") {
      return `<div class="prix prix-texte"><b>${echapper(c.prix_texte || "Sur demande")}</b></div>`;
    }
    const montant = Number(c.prix);
    if (montant === 0) return `<div class="prix"><b>${echapper(c.prix_texte || "Gratuit")}</b>${c.periode ? `<span>${echapper(c.periode)}</span>` : ""}</div>`;
    let affiche;
    try {
      affiche = new Intl.NumberFormat("fr-FR", { style: "currency", currency: c.devise || "XOF", maximumFractionDigits: 0 }).format(montant);
    } catch { affiche = `${nombre(montant)} ${c.devise || ""}`; }
    return `<div class="prix"><b>${echapper(affiche)}</b>${c.periode ? `<span>/ ${echapper(c.periode)}</span>` : ""}</div>`;
  }

  function valeurDroit(entree, plan) {
    const v = plan.droits?.[entree.cle] ?? entree.defaut ?? null;
    if (entree.type === "interrupteur") return v ? true : false;
    if (v === null) return "Illimité";
    return `${nombre(v)}${entree.unite && entree.type !== "quota" ? ` ${entree.unite}` : ""}`;
  }

  function carteOffre(plan, catalogue, site) {
    const c = plan.commercial || {};
    const points = (c.points || []).map((p) => `<li>${echapper(p)}</li>`);
    if (!points.length) {
      for (const e of catalogue) {
        const v = valeurDroit(e, plan);
        if (v === false) continue;
        points.push(`<li>${echapper(e.libelle_site || e.libelle)}${v === true ? "" : ` : <b>${echapper(v)}</b>`}</li>`);
      }
    }
    const lien = site.lien_commencer || "/login";
    return `<article class="carte offre${c.vedette ? " vedette" : ""}">
      ${c.vedette ? `<span class="ruban">${echapper(c.ruban || "Le plus choisi")}</span>` : ""}
      <h3>${echapper(plan.libelle)}</h3>
      <p class="accroche">${echapper(c.accroche || "")}</p>
      ${prixHtml(plan)}
      <ul>${points.join("")}</ul>
      <a class="bouton ${c.vedette ? "bouton-or" : "bouton-ligne"}" href="${echapper(lien)}">${echapper(c.bouton || "Commencer")}</a>
    </article>`;
  }

  function remplirTarifs(donnees) {
    const zones = document.querySelectorAll("[data-tarifs]");
    const plans = donnees?.plans || [];
    const catalogue = donnees?.catalogue || [];
    const site = donnees?.site || {};
    zones.forEach((zone) => {
      if (!plans.length) {
        zone.innerHTML = `<div class="tarifs-vide"><b>Les offres arrivent très bientôt.</b>
          Écrivez-nous pour être prévenu dès l'ouverture${site.contact_email ? ` : <a class="lien-fleche" href="mailto:${echapper(site.contact_email)}">${echapper(site.contact_email)}</a>` : "."}</div>`;
        return;
      }
      zone.innerHTML = `<div class="tarifs">${plans.map((p) => carteOffre(p, catalogue, site)).join("")}</div>`;
    });
    const tableau = document.querySelector("[data-comparatif]");
    if (tableau && plans.length && catalogue.length) {
      const tete = `<thead><tr><th>Ce qui est compris</th>${plans.map((p) => `<th>${echapper(p.libelle)}</th>`).join("")}</tr></thead>`;
      const corps = catalogue.map((e) => `<tr><td>${echapper(e.libelle_site || e.libelle)}</td>${plans.map((p) => {
        const v = valeurDroit(e, p);
        if (v === true) return '<td class="oui">✓</td>';
        if (v === false) return '<td class="non">—</td>';
        return `<td>${echapper(v)}</td>`;
      }).join("")}</tr>`).join("");
      tableau.innerHTML = `<div class="tableau-defile"><table class="comparatif">${tete}<tbody>${corps}</tbody></table></div>`;
      const section = document.querySelector("[data-section-comparatif]");
      if (section) section.hidden = false;
    }
  }

  function remplirSite(site) {
    if (!site) return;
    // Bouton principal : « Créer un compte » quand l'inscription est ouverte, sinon « Se connecter ».
    document.querySelectorAll("[data-libelle-commencer]").forEach((el) => {
      el.textContent = site.inscription_ouverte ? el.dataset.libelleCommencer : (el.dataset.libelleFerme || "Se connecter");
    });
    if (site.lien_commencer) document.querySelectorAll("[data-lien-commencer]").forEach((a) => { a.href = site.lien_commencer; });
    document.querySelectorAll("[data-contact]").forEach((a) => {
      if (site.contact_email) { a.href = `mailto:${site.contact_email}`; a.hidden = false; if (a.dataset.contact === "texte") a.textContent = site.contact_email; }
    });
    // Téléchargement de Mbiling Desktop pour Windows.
    document.querySelectorAll("[data-telecharger-windows]").forEach((a) => {
      if (site.windows_url) { a.href = site.windows_url; a.removeAttribute("aria-disabled"); }
      else { a.setAttribute("aria-disabled", "true"); a.querySelector("span")?.replaceChildren("Bientôt disponible"); }
    });
    const champs = { "windows-version": site.windows_version, "windows-taille": site.windows_taille, "windows-systeme": site.windows_systeme };
    for (const [id, v] of Object.entries(champs)) { const el = document.getElementById(id); if (el && v) el.textContent = v; }
    const cli = document.getElementById("commande-cli");
    if (cli) {
      const bloc = cli.closest("[data-bloc-cli]");
      if (site.commande_cli) { cli.textContent = site.commande_cli; if (bloc) bloc.hidden = false; }
    }
    const reseaux = document.querySelector("[data-reseaux]");
    if (reseaux && Array.isArray(site.reseaux) && site.reseaux.length) {
      reseaux.innerHTML = site.reseaux.map((r) => `<a href="${echapper(r.url)}" rel="noopener" target="_blank">${echapper(r.nom)}</a>`).join("");
    }
  }

  const besoinDonnees = document.querySelector("[data-tarifs], [data-telecharger-windows], [data-contact], [data-libelle-commencer]");
  if (besoinDonnees) {
    fetch("/site/donnees.json", { headers: { Accept: "application/json" }, cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((donnees) => { remplirSite(donnees?.site); remplirTarifs(donnees); });
  }

  const annee = document.getElementById("annee");
  if (annee) annee.textContent = String(new Date().getFullYear());
})();
