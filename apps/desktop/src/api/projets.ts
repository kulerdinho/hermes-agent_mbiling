import { mbilingApi } from './client'

/** Mbiling Projets côté Desktop : les mêmes routes `/api/projets` que Mbiling Web, sur la cellule connectée. */

export interface ProjetGabarit {
  id: string
  nom: string
  description?: string
  roles?: string[]
  etancheite_recommandee?: boolean
}

export interface ProjetRole {
  id: string
  nom: string
  mission?: string
}

export interface ProjetsCatalogue {
  gabarits: ProjetGabarit[]
  roles: ProjetRole[]
  roles_humains: ProjetRole[]
  types_groupe: { id: string; nom: string; description?: string }[]
}

export interface ProjetResume {
  id: string
  nom: string
  gabarit_id: string
  client: string
  statut: string
  sante: string
  raisons: string[]
  jours_restants: null | number
  actions_en_retard: number
  membres: number
  date_fin: string
  confidentiel: boolean | number
}

export interface ProjetMembre {
  membre_id: string
  nature: string
  role_id: string
  niveau_action: null | number
}

export interface ProjetExigence {
  numero: string
  titre: string
  texte?: string
}

export interface ProjetAmendement {
  id: string
  texte: string
  statut: string
  analyse?: null | { plan?: { op: string; raison: string; tache_id?: string; numeros?: string[] }[] }
}

export interface ProjetEntreeRegistre {
  id: number
  type: string
  texte: string
  responsable: string
  echeance: string
  statut: string
}

export interface ProjetFiche extends Omit<ProjetResume, 'actions_en_retard' | 'jours_restants' | 'membres' | 'raisons'> {
  objectif: string
  responsable: string
  membres: ProjetMembre[]
  jalons: { nom: string; echeance: string; statut: string }[]
  versions: { version: number; statut: string; motif: string }[]
  exigences: ProjetExigence[]
  brouillon: ProjetExigence[]
  groupes: { room_id: string; type_groupe: string; animateur: string; objectif: string; critere_fin: string }[]
  amendements: ProjetAmendement[]
  registre: ProjetEntreeRegistre[]
  sante_detail: { sante: string; raisons: string[]; jours_restants: null | number }
  carnet: string
  documents: ProjetDocument[]
  categories_documents: string[]
}

export interface ProjetDocument {
  id: string
  nom: string
  categorie: string
  description: string
  version: number
  taille: number
  lecture: string
  apercu: string
  ajoute_par: string
}

export interface ProjetDocumentTexte {
  id: string
  nom: string
  texte: string
  suite: null | number
  total: number
}

export interface ProjetGroupeDisponible {
  room_id: string
  nom: string
  membres: string[]
  projet_id: string
}

function lire<T>(path: string): Promise<T> {
  return mbilingApi<T>({ path })
}

function ecrire<T>(path: string, method: 'DELETE' | 'PATCH' | 'POST', body?: unknown): Promise<T> {
  return mbilingApi<T>({ path, method, ...(body === undefined ? {} : { body }) })
}

const id = (valeur: string) => encodeURIComponent(valeur)

export const projetsApi = {
  catalogue: () => lire<ProjetsCatalogue>('/api/projets/catalogue'),
  portefeuille: () => lire<{ projets: ProjetResume[]; totaux: Record<string, number> }>('/api/projets'),
  fiche: (projet: string) => lire<ProjetFiche>(`/api/projets/${id(projet)}`),
  groupesDisponibles: () => lire<{ groupes: ProjetGroupeDisponible[] }>('/api/projets/groupes-disponibles'),
  creer: (corps: Record<string, string>) => ecrire<{ id: string }>('/api/projets', 'POST', corps),
  modifier: (projet: string, corps: Record<string, string>) => ecrire(`/api/projets/${id(projet)}`, 'PATCH', corps),
  ajouterMembre: (projet: string, corps: { membre_id: string; nature: string; role_id: string }) =>
    ecrire(`/api/projets/${id(projet)}/membres`, 'POST', corps),
  retirerMembre: (projet: string, membre: ProjetMembre) =>
    ecrire(`/api/projets/${id(projet)}/membres/${id(membre.membre_id)}?role_id=${id(membre.role_id)}`, 'DELETE'),
  deciderVersion: (projet: string, version: number, accepte: boolean) =>
    ecrire(`/api/projets/${id(projet)}/cahier/${version}/decision`, 'POST', { accepte }),
  deposerAmendement: (projet: string, texte: string) =>
    ecrire(`/api/projets/${id(projet)}/amendements`, 'POST', { texte }),
  analyserAmendement: (amendement: string, changements: Record<string, string>[]) =>
    ecrire(`/api/projets/amendements/${id(amendement)}/analyse`, 'POST', { changements }),
  deciderAmendement: (amendement: string, accepte: boolean) =>
    ecrire(`/api/projets/amendements/${id(amendement)}/decision`, 'POST', { accepte }),
  replanifier: (amendement: string) => ecrire(`/api/projets/amendements/${id(amendement)}/replanifier`, 'POST'),
  lierGroupe: (projet: string, corps: Record<string, string>) =>
    ecrire(`/api/projets/${id(projet)}/groupes`, 'POST', corps),
  lancerPilote: (projet: string) => ecrire(`/api/projets/${id(projet)}/pilote`, 'POST'),
  cloreEntree: (projet: string, entree: number) => ecrire(`/api/projets/${id(projet)}/registre/${entree}/clore`, 'POST'),
  deposerDocument: (
    projet: string,
    corps: { nom: string; contenu_base64: string; categorie: string; description: string }
  ) => ecrire<ProjetDocument>(`/api/projets/${id(projet)}/documents/json`, 'POST', corps),
  lireDocument: (document: string, debut = 0) =>
    lire<ProjetDocumentTexte>(`/api/projets/documents/${id(document)}/texte?debut=${debut}`),
  retirerDocument: (document: string) => ecrire(`/api/projets/documents/${id(document)}`, 'DELETE')
}

/** Contenu d'un fichier choisi, encodé pour la route JSON (le pont du Desktop ne fait pas de multipart vers le Cloud). */
export async function encoderFichier(fichier: Blob): Promise<string> {
  const octets = new Uint8Array(await fichier.arrayBuffer())
  let binaire = ''

  for (let i = 0; i < octets.length; i += 0x8000) {
    binaire += String.fromCharCode(...octets.subarray(i, i + 0x8000))
  }

  return btoa(binaire)
}

/** « + E5 | titre », « ~ E2 | nouveau titre », « - E3 » par ligne → changements d'un amendement. */
export function lireChangements(texte: string): Record<string, string>[] {
  return texte
    .split('\n')
    .map(ligne => ligne.trim())
    .filter(Boolean)
    .map(ligne => {
      const signe = ligne[0]
      const [numero, titre = '', ...reste] = ligne
        .slice(1)
        .split('|')
        .map(x => x.trim())
      const action = signe === '+' ? 'ajouter' : signe === '-' ? 'abandonner' : 'modifier'
      const changement: Record<string, string> = { action, numero }
      const detail = reste.join(' | ')

      if (titre) {
        changement.titre = titre
      }

      if (detail) {
        changement.texte = detail
      }

      return changement
    })
}
