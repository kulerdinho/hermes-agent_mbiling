/* Thème Mbiling des pages du serveur de comptes : petits compléments, sans rien changer au fond.
   - suit le thème clair ou sombre choisi sur le site (même origine : même stockage local) ;
   - dans la fenêtre de connexion du site (iframe) : page compacte ; Google s'ouvre en pleine page
     (Google refuse d'être affiché dans une fenêtre) ;
   - « Continuer avec Google » choisi sur le site : on passe directement à Google ;
   - après une inscription sur le site, l'identifiant est déjà rempli ;
   - un numéro de téléphone saisi comme identifiant est remis au format du compte (+225…) ;
   - lien « Créer un compte » vers le formulaire d'inscription de Mbiling quand l'inscription est ouverte. */
(function () {
  "use strict";
  var racine = document.documentElement;
  var script = document.currentScript ? document.currentScript.src : "";
  var dansFenetre = false;
  try { dansFenetre = window.self !== window.top; } catch (e) { dansFenetre = true; }
  if (dansFenetre) racine.classList.add("dans-fenetre");

  function lire(cle, ageMax) {
    try {
      var v = JSON.parse(localStorage.getItem(cle) || "null");
      if (!v || Date.now() - (v.t || 0) > ageMax) { localStorage.removeItem(cle); return null; }
      return v;
    } catch (e) { return null; }
  }
  function oublier(cle) { try { localStorage.removeItem(cle); } catch (e) { /* stockage indisponible */ } }

  try { if (localStorage.getItem("mbiling-site-theme") === "clair") racine.setAttribute("data-theme", "clair"); } catch (e) { /* idem */ }

  var versGoogle = lire("mbiling-idp", 10 * 60 * 1000);
  if (versGoogle && !dansFenetre) racine.classList.add("mbiling-redirection");

  var indicatif = null;
  function chargerIndicatif() {
    if (!window.fetch) return;
    fetch("/management/public/inscription", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) { if (c && c.indicatif_defaut) indicatif = String(c.indicatif_defaut); })
      .catch(function () { /* sans indicatif : le numéro reste tel quel */ });
  }

  function normaliserTelephone(saisie) {
    var v = String(saisie || "").trim();
    if (!/^[+0-9][0-9\s.\-()\/]{6,}$/.test(v)) return v; // pas un numéro : email ou nom d'utilisateur
    var brut = v.replace(/[\s.\-()\/]/g, "");
    if (brut.charAt(0) === "+") return brut;
    if (brut.indexOf("00") === 0) return "+" + brut.slice(2);
    return indicatif ? "+" + indicatif + brut : v;
  }

  function lienInscription(conteneur) {
    var bloc = document.createElement("div");
    bloc.className = "mbiling-inscription";
    bloc.appendChild(document.createTextNode("Pas encore de compte ? "));
    var a = document.createElement("a");
    a.href = "/?inscription=1";
    a.target = "_top";
    a.textContent = "Créer un compte";
    a.addEventListener("click", function (ev) {
      if (!dansFenetre) return;
      ev.preventDefault();
      window.parent.postMessage({ mbiling: "inscription" }, window.location.origin);
    });
    bloc.appendChild(a);
    conteneur.appendChild(bloc);
  }

  document.addEventListener("DOMContentLoaded", function () {
    // Marque : logo et nom Mbiling à la place du nom du royaume.
    var marque = document.getElementById("kc-header-wrapper");
    if (marque && script) {
      var logo = script.replace(/\/js\/mbiling\.js.*$/, "/img/mbiling-80.png");
      marque.innerHTML = "";
      var a = document.createElement("a");
      a.className = "mbiling-marque"; a.href = "/"; a.setAttribute("aria-label", "Mbiling, accueil");
      var img = document.createElement("img"); img.src = logo; img.alt = ""; img.width = 42; img.height = 42;
      var b = document.createElement("b"); b.textContent = "Mbiling";
      a.appendChild(img); a.appendChild(b); marque.appendChild(a);
    }

    // Emblème Mbiling au-dessus de la question, et une ligne d'accueil en dessous (page de connexion).
    var titre = document.getElementById("kc-page-title");
    if (titre && script) {
      var embleme = document.createElement("div");
      embleme.className = "mbiling-embleme"; embleme.setAttribute("aria-hidden", "true");
      var anneau = document.createElement("span"); anneau.className = "anneau";
      var disque = document.createElement("span"); disque.className = "disque";
      var image = document.createElement("img");
      image.src = script.replace(/\/js\/mbiling\.js.*$/, "/img/mbiling-80.png"); image.alt = ""; image.width = 44; image.height = 44;
      disque.appendChild(image); embleme.appendChild(anneau); embleme.appendChild(disque);
      titre.parentNode.insertBefore(embleme, titre);
      if (document.getElementById("kc-form-login")) {
        var accueil = document.createElement("p");
        accueil.className = "mbiling-accueil";
        accueil.textContent = racine.getAttribute("data-mbiling-accueil") || "Vos agents Mbiling vous attendent.";
        titre.parentNode.insertBefore(accueil, titre.nextSibling);
      }
    }

    // Google et les autres fournisseurs : toujours en pleine page.
    var sociaux = document.querySelectorAll("#kc-social-providers a");
    for (var i = 0; i < sociaux.length; i++) sociaux[i].target = "_top";

    if (versGoogle) {
      oublier("mbiling-idp");
      var lien = document.getElementById("social-" + (versGoogle.idp || "google"));
      if (lien && !dansFenetre) { window.location.replace(lien.href); return; }
      if (lien && dansFenetre) { window.top.location.href = lien.href; return; }
      racine.classList.remove("mbiling-redirection");
    }

    var formulaire = document.getElementById("kc-form-login");
    var identifiant = document.getElementById("username");
    if (formulaire && identifiant) {
      chargerIndicatif();
      var prerempli = lire("mbiling-identifiant", 30 * 60 * 1000);
      if (prerempli && prerempli.v && !identifiant.value) {
        identifiant.value = prerempli.v;
        var mdp = document.getElementById("password");
        if (mdp) setTimeout(function () { mdp.focus(); }, 50);
      }
      oublier("mbiling-identifiant");
      formulaire.addEventListener("submit", function () { identifiant.value = normaliserTelephone(identifiant.value); });
    }

    // Lien vers le formulaire d'inscription de Mbiling (celui du serveur de comptes reste fermé).
    var natif = document.getElementById("kc-registration");
    if (natif) {
      natif.parentNode.removeChild(natif);
    }
    var zone = document.getElementById("kc-form-wrapper");
    if (zone && formulaire && window.fetch) {
      fetch("/site/donnees.json", { headers: { Accept: "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d && d.site && d.site.inscription_ouverte) lienInscription(zone); })
        .catch(function () { /* site indisponible : pas de lien */ });
    }
  });
})();
