/**
 * Textes du plugin « Navigateur du PC », rangés sous son identifiant (`mbiling_mains`) par
 * `ctx.i18n.register`. Les langues absentes retombent sur l'anglais.
 */

import { type PluginLocaleBundles, usePluginI18n } from '@mbiling/plugin-sdk'
import { useMemo } from 'react'

export type MainsMessages = {
  agentNavigue: string
  rouvrir: string
  reduire: string
  afficher: string
  agrandir: string
  fermer: string
  titre: string
  ouvrir: string
  ongletAffiche: string
  figer: string
  enDirect: string
  prendreMain: string
  rendreMain: string
  recherche: string
  aucunOnglet: string
  indisponible: (raison: string) => string
  premiereImage: string
  alt: string
  aide: string
  votreAgent: string
  ceQueJeFais: string
  laisseMain: string
  vousRegarde: string
  disponible: string
  journalVide: string
  echec: string
  auTravail: string
  fige: string
  dansNuage: string
  surPc: string
  aideNuage: string
  aidePc: string
}

const fr: MainsMessages = {
  agentNavigue: 'L’agent utilise le navigateur du PC',
  rouvrir: 'Rouvrir la vue en direct',
  reduire: 'Réduire',
  afficher: 'Afficher la vue',
  agrandir: 'Agrandir dans la page Navigateur du PC',
  fermer: 'Fermer jusqu’à la prochaine fois',
  titre: 'Navigateur du PC',
  ouvrir: 'Navigateur du PC : regarder l’agent en direct',
  ongletAffiche: 'Onglet affiché',
  figer: 'Figer',
  enDirect: 'En direct',
  prendreMain: 'Prendre la main',
  rendreMain: 'Rendre la main',
  recherche: 'Recherche du navigateur du PC…',
  aucunOnglet: 'Aucun onglet ouvert par l’agent sur le PC pour l’instant.',
  indisponible: raison => `Navigateur du PC indisponible : ${raison}`,
  premiereImage: 'Première image…',
  alt: 'Vue en direct du navigateur du PC',
  aide: 'Vous avez la main : cliquez dans l’image, faites défiler, tapez au clavier. L’agent continue en parallèle.',
  votreAgent: 'Votre agent',
  ceQueJeFais: 'Ce que je fais',
  laisseMain: 'Je vous laisse la main, je regarde.',
  vousRegarde: 'vous regarde',
  disponible: 'Disponible : je n’utilise pas le navigateur en ce moment.',
  journalVide: 'Le récit apparaîtra ici, geste par geste.',
  echec: 'Ça n’a pas marché, je m’adapte.',
  auTravail: 'au travail',
  fige: 'Figé',
  dansNuage: 'Dans le nuage',
  surPc: 'Sur votre PC',
  aideNuage: 'Aucun PC relié : l’agent travaille dans un navigateur du serveur, sans vos comptes ni vos fichiers.',
  aidePc: 'L’agent travaille dans le navigateur de votre PC.'
}

const en: MainsMessages = {
  agentNavigue: 'The agent is using the PC browser',
  rouvrir: 'Reopen the live view',
  reduire: 'Minimize',
  afficher: 'Show the view',
  agrandir: 'Expand in the PC browser page',
  fermer: 'Close until next time',
  titre: 'PC browser',
  ouvrir: 'PC browser: watch the agent live',
  ongletAffiche: 'Tab shown',
  figer: 'Freeze',
  enDirect: 'Live',
  prendreMain: 'Take control',
  rendreMain: 'Give back control',
  recherche: 'Looking for the PC browser…',
  aucunOnglet: 'The agent has not opened any tab on the PC yet.',
  indisponible: raison => `PC browser unavailable: ${raison}`,
  premiereImage: 'First frame…',
  alt: 'Live view of the PC browser',
  aide: 'You have control: click in the image, scroll, type on the keyboard. The agent keeps working alongside.',
  votreAgent: 'Your agent',
  ceQueJeFais: 'What I’m doing',
  laisseMain: 'You have control, I’m watching.',
  vousRegarde: 'is watching',
  disponible: 'Available: not using the browser right now.',
  journalVide: 'The story will appear here, step by step.',
  echec: 'That didn’t work, adjusting.',
  auTravail: 'working',
  fige: 'Frozen',
  dansNuage: 'In the cloud',
  surPc: 'On your PC',
  aideNuage: 'No PC connected: the agent works in a server browser, without your accounts or files.',
  aidePc: "The agent works in your PC's browser."
}

const es: MainsMessages = {
  agentNavigue: 'El agente está usando el navegador del PC',
  rouvrir: 'Volver a abrir la vista en directo',
  reduire: 'Minimizar',
  afficher: 'Mostrar la vista',
  agrandir: 'Ampliar en la página Navegador del PC',
  fermer: 'Cerrar hasta la próxima vez',
  titre: 'Navegador del PC',
  ouvrir: 'Navegador del PC: ver al agente en directo',
  ongletAffiche: 'Pestaña mostrada',
  figer: 'Congelar',
  enDirect: 'En directo',
  prendreMain: 'Tomar el control',
  rendreMain: 'Devolver el control',
  recherche: 'Buscando el navegador del PC…',
  aucunOnglet: 'El agente aún no ha abierto ninguna pestaña en el PC.',
  indisponible: raison => `Navegador del PC no disponible: ${raison}`,
  premiereImage: 'Primera imagen…',
  alt: 'Vista en directo del navegador del PC',
  aide: 'Tiene el control: haga clic en la imagen, desplácese, escriba con el teclado. El agente sigue trabajando.',
  votreAgent: 'Su agente',
  ceQueJeFais: 'Lo que hago',
  laisseMain: 'Le dejo el control, estoy mirando.',
  vousRegarde: 'le mira',
  disponible: 'Disponible: no uso el navegador ahora.',
  journalVide: 'El relato aparecerá aquí, paso a paso.',
  echec: 'No funcionó, me adapto.',
  auTravail: 'trabajando',
  fige: 'Congelado',
  dansNuage: 'En la nube',
  surPc: 'En su PC',
  aideNuage: 'Ningún PC conectado: el agente trabaja en un navegador del servidor, sin sus cuentas ni sus archivos.',
  aidePc: 'El agente trabaja en el navegador de su PC.'
}

const de: MainsMessages = {
  agentNavigue: 'Der Agent nutzt den PC-Browser',
  rouvrir: 'Live-Ansicht wieder öffnen',
  reduire: 'Minimieren',
  afficher: 'Ansicht anzeigen',
  agrandir: 'Auf der Seite PC-Browser vergrößern',
  fermer: 'Bis zum nächsten Mal schließen',
  titre: 'PC-Browser',
  ouvrir: 'PC-Browser: dem Agenten live zusehen',
  ongletAffiche: 'Angezeigter Tab',
  figer: 'Anhalten',
  enDirect: 'Live',
  prendreMain: 'Steuerung übernehmen',
  rendreMain: 'Steuerung zurückgeben',
  recherche: 'PC-Browser wird gesucht…',
  aucunOnglet: 'Der Agent hat auf dem PC noch keinen Tab geöffnet.',
  indisponible: raison => `PC-Browser nicht verfügbar: ${raison}`,
  premiereImage: 'Erstes Bild…',
  alt: 'Live-Ansicht des PC-Browsers',
  aide: 'Sie haben die Steuerung: ins Bild klicken, scrollen, tippen. Der Agent arbeitet parallel weiter.',
  votreAgent: 'Ihr Agent',
  ceQueJeFais: 'Was ich gerade tue',
  laisseMain: 'Sie haben die Steuerung, ich sehe zu.',
  vousRegarde: 'sieht zu',
  disponible: 'Verfügbar: Ich nutze den Browser gerade nicht.',
  journalVide: 'Hier erscheint der Verlauf, Schritt für Schritt.',
  echec: 'Das hat nicht geklappt, ich passe mich an.',
  auTravail: 'bei der Arbeit',
  fige: 'Angehalten',
  dansNuage: 'In der Cloud',
  surPc: 'Auf Ihrem PC',
  aideNuage: 'Kein PC verbunden: Der Agent arbeitet in einem Server-Browser, ohne Ihre Konten und Dateien.',
  aidePc: 'Der Agent arbeitet im Browser Ihres PCs.'
}

export const MAINS_LOCALES: PluginLocaleBundles = { fr, en, es, de }

export type MainsText = Omit<MainsMessages, 'indisponible'> & { indisponible: (raison: string) => string }

/** Les textes du plugin dans la langue de l'application. */
export function useMains(): MainsText {
  const t = usePluginI18n('mbiling_mains')

  return useMemo(() => {
    const texte = {} as Record<string, unknown>

    for (const cle of Object.keys(en) as (keyof MainsMessages)[]) {
      texte[cle] = cle === 'indisponible' ? (raison: string) => String(t(cle, raison)) : String(t(cle))
    }

    return texte as MainsText
  }, [t])
}
