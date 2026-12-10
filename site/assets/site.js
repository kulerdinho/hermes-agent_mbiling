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
    const lien = site.lien_commencer || "/?inscription=1";
    const ouvrir = site.lien_commencer ? "" : ' data-ouvrir="inscription"';
    return `<article class="carte offre${c.vedette ? " vedette" : ""}">
      ${c.vedette ? `<span class="ruban">${echapper(c.ruban || "Le plus choisi")}</span>` : ""}
      <h3>${echapper(plan.libelle)}</h3>
      <p class="accroche">${echapper(c.accroche || "")}</p>
      ${prixHtml(plan)}
      <ul>${points.join("")}</ul>
      <a class="bouton ${c.vedette ? "bouton-or" : "bouton-ligne"}" href="${echapper(lien)}"${ouvrir}>${echapper(c.bouton || "Commencer")}</a>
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
    // Un lien « Commencer » réglé dans Management remplace la fenêtre d'inscription de Mbiling.
    if (site.lien_commencer) document.querySelectorAll("[data-lien-commencer]").forEach((a) => { a.href = site.lien_commencer; a.removeAttribute("data-ouvrir"); });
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

  const donneesSite = fetch("/site/donnees.json", { headers: { Accept: "application/json" }, cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  donneesSite.then((donnees) => { remplirSite(donnees?.site); remplirTarifs(donnees); remplirDiaporama(donnees?.landing, donnees?.site); });

  /* ---------- Diaporama du hero (Management → Landing page) ---------- */
  const titreHtml = (titre) => echapper(titre).replace(/\*([^*]+)\*/g, '<span class="or">$1</span>');

  function diapoHtml(d, site, rang) {
    const fermee = !site?.inscription_ouverte;
    const principal = d.bouton ? (d.lien
      ? `<a class="bouton bouton-or bouton-grand" href="${echapper(d.lien)}">${echapper(d.bouton)}</a>`
      : `<a class="bouton bouton-or bouton-grand" href="/?inscription=1" data-ouvrir="inscription">${echapper(fermee ? "Accéder à Mbiling" : d.bouton)}</a>`) : "";
    const second = d.bouton2 && d.lien2 ? `<a class="bouton bouton-ligne bouton-grand" href="${echapper(d.lien2)}">${echapper(d.bouton2)}</a>` : "";
    return `<div class="diapo" role="group" aria-roledescription="diapositive">
      ${d.surtitre || d.pastille ? `<span class="surtitre">${d.pastille ? `<span class="pastille">${echapper(d.pastille)}</span>` : ""}${echapper(d.surtitre || "")}</span>` : ""}
      ${rang === 0 ? `<h1 class="titre-hero">${titreHtml(d.titre)}</h1>` : `<p class="titre-hero" role="heading" aria-level="2">${titreHtml(d.titre)}</p>`}
      ${d.texte ? `<p class="chapeau">${echapper(d.texte)}</p>` : ""}
      ${principal || second ? `<div class="hero-actions">${principal}${second}</div>` : ""}
    </div>`;
  }

  function remplirDiaporama(landing, site) {
    const zone = document.querySelector("[data-diaporama]");
    const diapos = landing?.diapositives || [];
    if (!zone || !diapos.length) return;
    // Un seul titre de page (h1) : celui de la première diapositive.
    zone.innerHTML = diapos.map((d, i) => diapoHtml(d, site, i)).join("");
    const elements = [...zone.querySelectorAll(".diapo")];
    zone.classList.add("pret");
    let courante = 0;
    const points = document.querySelector("[data-points-diaporama]");
    const montrer = (n) => {
      courante = (n + elements.length) % elements.length;
      elements.forEach((el, i) => { el.classList.toggle("active", i === courante); el.toggleAttribute("inert", i !== courante); });
      points?.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-selected", String(i === courante)));
    };
    if (points && elements.length > 1) {
      points.innerHTML = elements.map((_, i) => `<button type="button" role="tab" aria-label="Diapositive ${i + 1}"></button>`).join("");
      points.hidden = false;
      points.setAttribute("role", "tablist");
      points.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b) { montrer([...points.children].indexOf(b)); relancer(); }
      });
    }
    montrer(0);
    const reduit = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let minuteur = null;
    const relancer = () => {
      clearInterval(minuteur);
      if (landing.defilement && !reduit && elements.length > 1) {
        minuteur = setInterval(() => montrer(courante + 1), Math.max(3, Number(landing.intervalle_secondes) || 7) * 1000);
      }
    };
    const texte = zone.closest(".hero-texte") || zone;
    texte.addEventListener("pointerenter", () => clearInterval(minuteur));
    texte.addEventListener("pointerleave", relancer);
    texte.addEventListener("focusin", () => clearInterval(minuteur));
    texte.addEventListener("focusout", relancer);
    relancer();
  }

  /* ---------- Fenêtres « Se connecter » et « Commencer » ---------- */
  // « Se connecter » : la page de connexion du serveur de comptes (thème Mbiling) dans une fenêtre.
  // Une fois connecté, /site/connecte.html fait passer toute la page dans Mbiling Web.
  // « Commencer » : le formulaire d'inscription de Mbiling (Management → Inscription).
  const GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  const MODES = { email: "Email", telephone: "Téléphone", identifiant: "Nom d'utilisateur" };
  const parametres = new URLSearchParams(window.location.search);
  const suite = (() => { const s = parametres.get("next") || ""; return /^\/(?!\/)/.test(s) ? s : ""; })();
  let fenetre = null;
  let configuration = null;

  const memoriser = (cle, valeur) => { try { localStorage.setItem(cle, JSON.stringify({ ...valeur, t: Date.now() })); } catch { /* rien */ } };

  async function lienConnexion() {
    const site = (await donneesSite)?.site || {};
    const base = site.lien_connexion || "/auth/login?provider=self-hosted";
    const retour = `/site/connecte.html${suite ? `?suite=${encodeURIComponent(suite)}` : ""}`;
    return `${base}${base.includes("?") ? "&" : "?"}next=${encodeURIComponent(retour)}`;
  }

  function creerFenetre() {
    if (fenetre) return fenetre;
    fenetre = document.createElement("dialog");
    fenetre.className = "fenetre-compte";
    fenetre.setAttribute("aria-label", "Compte Mbiling");
    fenetre.innerHTML = `
      <button class="bouton-icone fermer" type="button" aria-label="Fermer" data-fermer>✕</button>
      <div class="vue vue-connexion"><div class="chargement">Chargement…</div><iframe title="Connexion à Mbiling"></iframe></div>
      <div class="vue vue-inscription"><div class="inscription" data-inscription></div></div>`;
    document.body.appendChild(fenetre);
    fenetre.addEventListener("click", (e) => {
      if (e.target === fenetre || e.target.closest("[data-fermer]")) fenetre.close();
    });
    const cadre = fenetre.querySelector("iframe");
    // La fenêtre prend la hauteur de la page de connexion (même origine : sa taille se lit).
    let observateur = null;
    const ajuster = () => {
      try {
        // La carte elle-même (la page, elle, fait au moins la hauteur de la fenêtre et ne rétrécirait jamais).
        const carte = cadre.contentDocument?.querySelector(".pf-v5-c-login__container");
        if (carte) cadre.style.height = `${Math.min(Math.ceil(carte.getBoundingClientRect().height) + 2, window.innerHeight - 48)}px`;
      } catch { /* autre origine (ex. Google) : hauteur par défaut */ }
    };
    cadre.addEventListener("load", () => {
      fenetre.querySelector(".vue-connexion").classList.add("charge");
      observateur?.disconnect();
      try {
        observateur = new ResizeObserver(ajuster);
        observateur.observe(cadre.contentDocument.querySelector(".pf-v5-c-login__container") || cadre.contentDocument.body);
      } catch { /* rien */ }
      ajuster();
    });
    window.addEventListener("message", (e) => {
      if (e.origin === window.location.origin && e.data?.mbiling === "inscription") ouvrir("inscription");
    });
    return fenetre;
  }

  async function ouvrir(vue) {
    const f = creerFenetre();
    if (vue === "inscription") {
      configuration = configuration || await fetch("/management/public/inscription", { headers: { Accept: "application/json" }, cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!configuration?.ouverte) vue = "connexion";
    }
    f.querySelectorAll(".vue").forEach((v) => v.classList.toggle("active", v.classList.contains(`vue-${vue}`)));
    if (vue === "connexion") {
      const cadre = f.querySelector("iframe");
      f.querySelector(".vue-connexion").classList.remove("charge");
      cadre.src = await lienConnexion();
    } else {
      dessinerInscription(f.querySelector("[data-inscription]"));
    }
    if (!f.open) f.showModal();
  }

  document.addEventListener("click", (e) => {
    const lien = e.target.closest("[data-ouvrir]");
    if (!lien || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    ouvrir(lien.getAttribute("data-ouvrir"));
  });
  if (parametres.has("inscription") || parametres.has("connexion")) {
    ouvrir(parametres.has("inscription") ? "inscription" : "connexion");
    history.replaceState(null, "", window.location.pathname + window.location.hash);
  }

  function dessinerInscription(zone) {
    const c = configuration;
    const modes = c.modes || [];
    let mode = modes[0];
    const minimum = c.mot_de_passe_min || 8;
    // Coordonnées (pays, ville, code pays + téléphone) : obligatoires, facultatives ou non demandées,
    // selon Management → Inscription.
    const regles = c.champs || {};
    const estDemande = (k) => regles[k] && regles[k] !== "masque";
    const libelle = (k, texte) => `${texte}${regles[k] === "facultatif" ? " <small>(facultatif)</small>" : ""}`;
    const paysDefaut = (c.pays || []).find((p) => p.code === c.pays_defaut);
    const indicatifDefaut = paysDefaut ? paysDefaut.indicatif : (c.indicatif_defaut || "");
    const optionsPays = (c.pays || []).map((p) => `<option value="${echapper(p.code)}" data-indicatif="${echapper(p.indicatif)}"${
      p.code === c.pays_defaut ? " selected" : ""}>${echapper(p.nom)}</option>`).join("");
    const coordonnees = `
        ${estDemande("pays") || estDemande("ville") ? `<div class="deux-champs">
          ${estDemande("pays") ? `<label class="champ"><span>${libelle("pays", "Pays")}</span><select name="pays" autocomplete="country">${
            paysDefaut ? "" : '<option value="">Choisissez…</option>'}${optionsPays}</select><small class="etat"></small></label>` : ""}
          ${estDemande("ville") ? `<label class="champ"><span>${libelle("ville", "Ville")}</span><input name="ville" autocomplete="address-level2" maxlength="80" placeholder="ex. Abidjan"><small class="etat"></small></label>` : ""}
        </div>` : ""}
        ${estDemande("telephone") ? `<label class="champ" data-coord-tel><span>${libelle("telephone", "Téléphone")}</span>
          <div class="ligne-tel"><input name="indicatif" inputmode="tel" maxlength="5" aria-label="Code pays" value="${indicatifDefaut ? `+${echapper(indicatifDefaut)}` : ""}" placeholder="+225"><input name="telephone_contact" type="tel" autocomplete="tel-national" inputmode="tel" placeholder="07 00 00 00 00" aria-label="Numéro de téléphone"></div>
          <small class="etat"></small></label>` : ""}`;
    zone.innerHTML = `
      <h2>Créer votre compte</h2>
      <p class="sous-titre">Quelques secondes, puis vous entrez dans Mbiling.</p>
      ${c.google ? `<button class="bouton bouton-ligne google" type="button" data-google>${GOOGLE}Continuer avec Google</button>` : ""}
      ${c.google && modes.length ? '<div class="separateur">ou</div>' : ""}
      ${modes.length ? `
      <form novalidate data-formulaire-inscription>
        ${modes.length > 1 ? `<div class="onglets-mode" role="tablist">${modes.map((m) => `<button type="button" role="tab" data-mode="${m}">${MODES[m]}</button>`).join("")}</div>` : ""}
        <label class="champ" data-champ="email"><span>Adresse email</span><input name="email" type="email" autocomplete="email" inputmode="email" placeholder="vous@exemple.com"><small class="etat"></small></label>
        <div data-champ="telephone">
          <label class="champ" data-champ-tel><span>Numéro de téléphone</span>
            <div class="ligne-code"><input name="telephone" type="tel" autocomplete="tel" inputmode="tel" placeholder="+${echapper(indicatifDefaut)} 07 00 00 00 00"><button class="bouton bouton-ligne" type="button" data-envoyer-code>Recevoir le code</button></div>
            <small class="etat"></small></label>
          <label class="champ" data-champ-code hidden><span>Code reçu par SMS</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 chiffres"><small class="etat"></small></label>
        </div>
        <div data-champ="identifiant">
          <label class="champ"><span>Nom d'utilisateur</span><input name="identifiant" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="ex. awa.kone"><small class="etat"></small></label>
          <p class="avertissement">Sans email ni téléphone, un mot de passe oublié ne pourra pas être récupéré : notez-le bien.</p>
        </div>
        ${coordonnees}
        <label class="champ"><span>Votre nom <small>(facultatif)</small></span><input name="nom" autocomplete="name" maxlength="80"><small class="etat"></small></label>
        <label class="champ" data-champ-mdp><span>Mot de passe</span><input name="mot_de_passe" type="password" autocomplete="new-password" minlength="${minimum}"><small class="etat">${minimum} caractères au moins.</small></label>
        <label class="champ" data-champ-confirmation><span>Confirmez le mot de passe</span><input name="confirmation" type="password" autocomplete="new-password"><small class="etat"></small></label>
        <label class="piege" aria-hidden="true">Site web <input name="site_web" tabindex="-1" autocomplete="off"></label>
        <p class="erreur-generale" data-erreur hidden></p>
        <button class="bouton bouton-or bouton-grand" type="submit">Créer mon compte</button>
      </form>` : ""}
      <p class="basculer">Déjà un compte ? <button type="button" data-vers-connexion>Se connecter</button></p>`;

    zone.querySelector("[data-vers-connexion]").addEventListener("click", () => ouvrir("connexion"));
    zone.querySelector("[data-google]")?.addEventListener("click", async () => {
      memoriser("mbiling-idp", { idp: "google" });
      window.location.href = await lienConnexion();
    });
    const form = zone.querySelector("[data-formulaire-inscription]");
    if (!form) return;

    const etat = (champ, classe, texte) => {
      champ.classList.remove("ok", "erreur");
      if (classe) champ.classList.add(classe);
      champ.querySelector(".etat").textContent = texte || "";
    };
    const champDe = (nom) => form.querySelector(`[name="${nom}"]`).closest(".champ");
    const pris = {};

    const choisirMode = (m) => {
      mode = m;
      form.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
      form.querySelectorAll("[data-champ]").forEach((el) => { el.hidden = el.dataset.champ !== m; });
      // En inscription par téléphone, le numéro vérifié par SMS sert de téléphone.
      const tel = form.querySelector("[data-coord-tel]");
      if (tel) tel.hidden = m === "telephone";
      form.querySelector("[data-erreur]").hidden = true;
    };
    form.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => choisirMode(b.dataset.mode)));
    choisirMode(mode);

    // « Déjà pris ? » pendant la saisie : réponse claire tout de suite.
    let attente = null;
    let demande = 0;
    const verifier = (nom) => {
      const champ = champDe(nom);
      const valeur = form.elements[nom].value.trim();
      clearTimeout(attente);
      delete pris[nom];
      if (!valeur) { etat(champ, "", ""); return; }
      etat(champ, "", "Vérification…");
      attente = setTimeout(async () => {
        const numero = ++demande;
        const r = await fetch(`/management/public/inscription/disponible?champ=${nom}&valeur=${encodeURIComponent(valeur)}`, { cache: "no-store" })
          .then((x) => x.json()).catch(() => null);
        if (numero !== demande || !r) { if (!r) etat(champ, "", ""); return; }
        if (r.erreur) { etat(champ, "", r.erreur); return; }
        if (r.disponible) etat(champ, "ok", nom === "identifiant" ? "Ce nom est libre." : "C'est bon, aucun compte ne l'utilise.");
        else { pris[nom] = r.message; etat(champ, "erreur", r.message); }
      }, 450);
    };
    ["email", "identifiant", "telephone"].forEach((nom) => form.elements[nom]?.addEventListener("input", () => verifier(nom)));

    // Le code pays suit le pays choisi (il reste modifiable).
    const indicatifChoisi = () => {
      const saisi = form.elements.indicatif?.value.trim();
      if (saisi) return saisi;
      const option = form.elements.pays?.selectedOptions[0];
      return option?.dataset.indicatif ? `+${option.dataset.indicatif}` : "";
    };
    form.elements.pays?.addEventListener("change", () => {
      const option = form.elements.pays.selectedOptions[0];
      if (option?.dataset.indicatif && form.elements.indicatif) form.elements.indicatif.value = `+${option.dataset.indicatif}`;
      if (form.elements.telephone) form.elements.telephone.placeholder = `+${option?.dataset.indicatif || ""} 07 00 00 00 00`;
      etat(champDe("pays"), "", "");
    });
    ["ville", "telephone_contact"].forEach((nom) => form.elements[nom]?.addEventListener("input", () => etat(champDe(nom), "", "")));

    const mdp = form.elements.mot_de_passe;
    const conf = form.elements.confirmation;
    const verifierMdp = () => {
      const champ = champDe("mot_de_passe");
      if (!mdp.value) etat(champ, "", `${minimum} caractères au moins.`);
      else if (mdp.value.length < minimum) etat(champ, "erreur", `Encore ${minimum - mdp.value.length} caractère(s) au moins.`);
      else etat(champ, "ok", "Longueur suffisante.");
      if (conf.value) etat(champDe("confirmation"), conf.value === mdp.value ? "ok" : "erreur",
        conf.value === mdp.value ? "Les deux mots de passe sont identiques." : "Les deux mots de passe sont différents.");
    };
    mdp.addEventListener("input", verifierMdp);
    conf.addEventListener("input", verifierMdp);

    const montrerErreur = (texte) => { const p = form.querySelector("[data-erreur]"); p.textContent = texte; p.hidden = !texte; };
    const poster = (url, corps) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(corps) })
      .then(async (r) => ({ statut: r.status, corps: await r.json().catch(() => ({})) }))
      .catch(() => ({ statut: 0, corps: { erreur: "Connexion impossible. Vérifiez votre accès à internet et réessayez." } }));

    form.querySelector("[data-envoyer-code]")?.addEventListener("click", async (e) => {
      const bouton = e.currentTarget;
      const champ = champDe("telephone");
      bouton.disabled = true;
      const { statut, corps } = await poster("/management/public/inscription/code", { telephone: form.elements.telephone.value, indicatif: indicatifChoisi() });
      if (statut === 200) {
        etat(champ, "ok", `Code envoyé au ${corps.telephone}. Il est valable ${corps.expire_minutes} minutes.`);
        form.querySelector("[data-champ-code]").hidden = false;
        form.elements.code.focus();
        let reste = 60;
        const compte = setInterval(() => {
          reste -= 1;
          bouton.textContent = reste > 0 ? `Renvoyer (${reste} s)` : "Renvoyer le code";
          if (reste <= 0) { clearInterval(compte); bouton.disabled = false; }
        }, 1000);
      } else {
        etat(champ, "erreur", corps.erreur || "L'envoi du code a échoué.");
        bouton.disabled = false;
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      montrerErreur("");
      if (pris[mode]) { montrerErreur(pris[mode]); return; }
      if (mdp.value.length < minimum) { verifierMdp(); mdp.focus(); return; }
      if (mdp.value !== conf.value) { etat(champDe("confirmation"), "erreur", "Les deux mots de passe sont différents."); conf.focus(); return; }
      const bouton = form.querySelector('[type="submit"]');
      bouton.disabled = true;
      bouton.textContent = "Création du compte…";
      const corps = { mode, [mode]: form.elements[mode].value, nom: form.elements.nom.value, mot_de_passe: mdp.value,
        code: form.elements.code?.value || "", site_web: form.elements.site_web.value,
        pays: form.elements.pays?.value || "", ville: form.elements.ville?.value || "",
        indicatif: indicatifChoisi(), telephone_contact: form.elements.telephone_contact?.value || "" };
      const r = await poster("/management/public/inscription", corps);
      bouton.disabled = false;
      bouton.textContent = "Créer mon compte";
      if (r.statut === 201) {
        memoriser("mbiling-identifiant", { v: r.corps.identifiant });
        zone.innerHTML = `<div class="reussite"><b>Votre compte est créé.</b><p class="sous-titre">${
          r.corps.verification_email ? "Connectez-vous : un email vous demandera ensuite de confirmer votre adresse." : "Connectez-vous avec votre mot de passe pour entrer dans Mbiling."}</p></div>`;
        setTimeout(() => ouvrir("connexion"), 1400);
        return;
      }
      const champ = r.corps.champ && (r.corps.champ === "code" ? form.querySelector("[data-champ-code]") : champDe(r.corps.champ === mode ? mode : r.corps.champ));
      if (champ) { etat(champ, "erreur", r.corps.erreur); champ.querySelector("input, select")?.focus(); }
      else montrerErreur(r.corps.erreur || "La création du compte a échoué. Réessayez dans un instant.");
    });
  }

  const annee = document.getElementById("annee");
  if (annee) annee.textContent = String(new Date().getFullYear());
})();
