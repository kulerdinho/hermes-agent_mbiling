import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import {
  encoderFichier,
  lireChangements,
  type ProjetDocumentTexte,
  type ProjetFiche,
  type ProjetGroupeDisponible,
  type ProjetMembre,
  type ProjetResume,
  type ProjetsCatalogue,
  projetsApi
} from '@/api/projets'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { Panel, PanelBody, PanelDetail, PanelEmpty, PanelHeader, PanelList, PanelListRow } from '../overlays/panel'

// Projets (Mbiling Projets) : le portefeuille de la cellule et la fiche de chaque projet, comme dans
// Mbiling Web. Les gabarits, rôles et types de groupe viennent du serveur : rien n'est figé ici.

const SANTES: Record<string, { libelle: string; point: string; texte: string }> = {
  bon: { libelle: 'Bon', point: 'bg-emerald-500', texte: 'text-emerald-500' },
  a_surveiller: { libelle: 'À surveiller', point: 'bg-amber-500', texte: 'text-amber-500' },
  en_danger: { libelle: 'En danger', point: 'bg-red-500', texte: 'text-red-500' }
}

const STATUTS: Record<string, string> = {
  brouillon: 'Cadrage',
  en_cours: 'En cours',
  en_pause: 'En pause',
  termine: 'Terminé',
  archive: 'Archivé'
}

const TYPES_REGISTRE: Record<string, string> = {
  decision: 'Décision',
  action: 'Action',
  blocage: 'Blocage',
  question: 'Question',
  risque: 'Risque',
  livrable: 'Livrable',
  lecon: 'Leçon'
}

const ETATS_AMENDEMENT: Record<string, string> = {
  soumis: 'Déposé, à analyser',
  analyse: 'Analysé, à décider',
  accepte: 'Accepté, à replanifier',
  refuse: 'Refusé',
  applique: 'Appliqué'
}

const OPERATIONS: Record<string, string> = {
  creer: 'Nouvelle tâche',
  annuler: 'Tâche annulée',
  modifier: 'Tâche modifiée',
  prevenir: 'Agent prévenu (travail en cours)',
  creer_evolution: 'Évolution (travail validé conservé)'
}

const ONGLETS = ["Vue d'ensemble", 'Équipe', 'Cahier', 'Amendements', 'Groupes', 'Documents', 'Carnet'] as const
type Onglet = (typeof ONGLETS)[number]

const SAISIE =
  'w-full rounded-[3px] border border-border bg-transparent px-2 py-1 text-xs text-foreground outline-none focus:border-ring'

function erreurLisible(erreur: unknown): string {
  return erreur instanceof Error && erreur.message ? erreur.message : "L'opération a échoué."
}

function Sante({ valeur }: { valeur: string }) {
  const s = SANTES[valeur]

  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', s?.texte ?? 'text-muted-foreground')}>
      <span className={cn('size-2 rounded-full', s?.point ?? 'bg-muted-foreground')} />
      {s?.libelle ?? (valeur || '—')}
    </span>
  )
}

function Section({ action, children, titre }: { action?: ReactNode; children: ReactNode; titre: string }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground/90">{titre}</h3>
        {action}
      </div>
      <div className="text-xs text-foreground/85">{children}</div>
    </section>
  )
}

function Champ({ children, libelle }: { children: ReactNode; libelle: string }) {
  return (
    <label className="flex flex-col gap-1 text-[0.6875rem] text-muted-foreground">
      {libelle}
      {children}
    </label>
  )
}

// ------------------------------------------------------------------------------------- création

function NouveauProjet({ catalogue, cree }: { catalogue: ProjetsCatalogue; cree: (id: string) => void }) {
  const [valeurs, setValeurs] = useState({
    nom: '',
    gabarit_id: catalogue.gabarits[0]?.id ?? '',
    client: '',
    objectif: '',
    date_debut: '',
    date_fin: ''
  })

  const [erreur, setErreur] = useState('')
  const choisi = catalogue.gabarits.find(g => g.id === valeurs.gabarit_id)
  const changer = (cle: keyof typeof valeurs) => (e: { target: { value: string } }) =>
    setValeurs({ ...valeurs, [cle]: e.target.value })

  const creer = async () => {
    setErreur('')

    try {
      cree((await projetsApi.creer(valeurs)).id)
    } catch (e) {
      setErreur(erreurLisible(e))
    }
  }

  return (
    <Section titre="Nouveau projet">
      <div className="grid gap-2 sm:grid-cols-2">
        <Champ libelle="Nom">
          <input className={SAISIE} onChange={changer('nom')} value={valeurs.nom} />
        </Champ>
        <Champ libelle="Type de projet">
          <select className={SAISIE} onChange={changer('gabarit_id')} value={valeurs.gabarit_id}>
            {catalogue.gabarits.map(g => (
              <option key={g.id} value={g.id}>
                {g.nom}
              </option>
            ))}
          </select>
        </Champ>
        <Champ libelle="Client">
          <input className={SAISIE} onChange={changer('client')} value={valeurs.client} />
        </Champ>
        <Champ libelle="Résultat attendu">
          <input className={SAISIE} onChange={changer('objectif')} value={valeurs.objectif} />
        </Champ>
        <Champ libelle="Début">
          <input className={SAISIE} onChange={changer('date_debut')} type="date" value={valeurs.date_debut} />
        </Champ>
        <Champ libelle="Fin">
          <input className={SAISIE} onChange={changer('date_fin')} type="date" value={valeurs.date_fin} />
        </Champ>
      </div>
      {choisi?.description ? <p className="mt-2 text-muted-foreground">{choisi.description}</p> : null}
      {choisi?.etancheite_recommandee ? (
        <p className="mt-1 text-muted-foreground">Confidentiel par défaut : seuls ses membres le voient.</p>
      ) : null}
      {erreur ? <p className="mt-2 text-red-500">{erreur}</p> : null}
      <Button className="mt-3" disabled={!valeurs.nom.trim() || !valeurs.gabarit_id} onClick={creer} size="sm">
        Créer le projet
      </Button>
    </Section>
  )
}

// ----------------------------------------------------------------------------------------- fiche

function Fiche({
  catalogue,
  fiche,
  agir
}: {
  catalogue: ProjetsCatalogue
  fiche: ProjetFiche
  agir: (action: () => Promise<unknown>) => void
}) {
  const [onglet, setOnglet] = useState<Onglet>("Vue d'ensemble")
  const gabarit = catalogue.gabarits.find(g => g.id === fiche.gabarit_id)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{fiche.nom}</h3>
          <p className="text-xs text-muted-foreground">
            {gabarit?.nom ?? fiche.gabarit_id}
            {fiche.client ? ` · ${fiche.client}` : ''}
            {fiche.date_fin ? ` · fin le ${fiche.date_fin}` : ''}
            {fiche.confidentiel ? ' · confidentiel' : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Sante valeur={fiche.sante} />
          <select
            aria-label="Statut du projet"
            className={cn(SAISIE, 'w-auto')}
            onChange={e => agir(() => projetsApi.modifier(fiche.id, { statut: e.target.value }))}
            value={fiche.statut}
          >
            {Object.entries(STATUTS).map(([cle, libelle]) => (
              <option key={cle} value={cle}>
                {libelle}
              </option>
            ))}
          </select>
          <Button
            onClick={() => agir(() => projetsApi.lancerPilote(fiche.id))}
            size="sm"
            title="Met à jour la santé, le registre et la charte des groupes, et relance les retards"
            variant="outline"
          >
            Lancer le pilote
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1" role="tablist">
        {ONGLETS.map(o => (
          <Button
            aria-selected={onglet === o}
            key={o}
            onClick={() => setOnglet(o)}
            role="tab"
            size="xs"
            variant={onglet === o ? 'secondary' : 'ghost'}
          >
            {o}
          </Button>
        ))}
      </div>

      {onglet === "Vue d'ensemble" && <VueEnsemble agir={agir} fiche={fiche} />}
      {onglet === 'Équipe' && <Equipe agir={agir} catalogue={catalogue} fiche={fiche} />}
      {onglet === 'Cahier' && <Cahier agir={agir} fiche={fiche} />}
      {onglet === 'Amendements' && <Amendements agir={agir} fiche={fiche} />}
      {onglet === 'Groupes' && <Groupes agir={agir} catalogue={catalogue} fiche={fiche} />}
      {onglet === 'Documents' && <Documents agir={agir} fiche={fiche} />}
      {onglet === 'Carnet' && (
        <Section titre="Carnet du projet (ce que lisent les agents)">
          <pre className="whitespace-pre-wrap font-sans">{fiche.carnet}</pre>
        </Section>
      )}
    </div>
  )
}

function VueEnsemble({ agir, fiche }: { agir: (a: () => Promise<unknown>) => void; fiche: ProjetFiche }) {
  const ouvertes = fiche.registre.filter(r => r.statut === 'ouvert')

  return (
    <div className="space-y-4">
      <Section titre="Santé">
        <Sante valeur={fiche.sante_detail.sante} />
        <ul className="mt-1 list-disc pl-5 text-muted-foreground">
          {fiche.sante_detail.raisons.length ? (
            fiche.sante_detail.raisons.map(r => <li key={r}>{r}</li>)
          ) : (
            <li>Rien à signaler.</li>
          )}
        </ul>
        {fiche.objectif ? <p className="mt-2">Résultat attendu : {fiche.objectif}</p> : null}
      </Section>
      <Section titre="Jalons">
        <ul className="space-y-0.5">
          {fiche.jalons.map(j => (
            <li className="flex justify-between" key={j.nom}>
              <span>{j.nom}</span>
              <span className="text-muted-foreground">{j.echeance || '—'}</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section titre={`Registre (${ouvertes.length} ouvert${ouvertes.length > 1 ? 's' : ''})`}>
        <p className="mb-1 text-muted-foreground">
          Rempli tout seul par les messages typés des groupes : [DÉCISION], [ACTION] @agent AAAA-MM-JJ, [RISQUE],
          [BLOCAGE], [LEÇON]…
        </p>
        {ouvertes.length === 0 ? (
          <p className="text-muted-foreground">Rien d'ouvert.</p>
        ) : (
          <ul className="space-y-1">
            {ouvertes.map(r => (
              <li className="flex items-start justify-between gap-2" key={r.id}>
                <span>
                  <span className="mr-1.5 font-semibold uppercase text-muted-foreground">
                    {TYPES_REGISTRE[r.type] ?? r.type}
                  </span>
                  {r.texte}
                  {r.responsable ? <span className="ml-1.5 text-muted-foreground">@{r.responsable}</span> : null}
                  {r.echeance ? <span className="ml-1.5 text-muted-foreground">pour le {r.echeance}</span> : null}
                </span>
                <Button onClick={() => agir(() => projetsApi.cloreEntree(fiche.id, r.id))} size="xs" variant="ghost">
                  Clore
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

function Equipe({
  agir,
  catalogue,
  fiche
}: {
  agir: (a: () => Promise<unknown>) => void
  catalogue: ProjetsCatalogue
  fiche: ProjetFiche
}) {
  const [nature, setNature] = useState('agent')
  const [membre, setMembre] = useState('')
  const [role, setRole] = useState('')
  const prevus = useMemo(() => new Set(catalogue.gabarits.find(g => g.id === fiche.gabarit_id)?.roles ?? []), [
    catalogue.gabarits,
    fiche.gabarit_id
  ])
  const roles =
    nature === 'agent'
      ? [...catalogue.roles].sort((a, b) => Number(prevus.has(b.id)) - Number(prevus.has(a.id)))
      : catalogue.roles_humains
  const nomRole = (cle: string) => [...catalogue.roles, ...catalogue.roles_humains].find(r => r.id === cle)?.nom ?? cle
  const retirer = (m: ProjetMembre) => agir(() => projetsApi.retirerMembre(fiche.id, m))

  return (
    <div className="space-y-4">
      <Section titre={`Équipe (${fiche.membres.length})`}>
        <ul className="space-y-1">
          {fiche.membres.map(m => (
            <li className="flex items-center justify-between" key={`${m.membre_id}:${m.role_id}`}>
              <span>
                <span className="font-medium">{m.nature === 'agent' ? `@${m.membre_id}` : m.membre_id}</span>
                <span className="ml-2 text-muted-foreground">{nomRole(m.role_id)}</span>
                {m.niveau_action !== null ? (
                  <span className="ml-2 text-muted-foreground">niveau {m.niveau_action}</span>
                ) : null}
              </span>
              <Button onClick={() => retirer(m)} size="xs" variant="ghost">
                Retirer
              </Button>
            </li>
          ))}
        </ul>
      </Section>
      <Section titre="Ajouter à l'équipe">
        <div className="grid gap-2 sm:grid-cols-3">
          <Champ libelle="Qui">
            <select
              className={SAISIE}
              onChange={e => {
                setNature(e.target.value)
                setRole('')
              }}
              value={nature}
            >
              <option value="agent">Un agent</option>
              <option value="humain">Une personne</option>
            </select>
          </Champ>
          <Champ libelle={nature === 'agent' ? 'Agent' : 'Compte'}>
            <input className={SAISIE} onChange={e => setMembre(e.target.value)} value={membre} />
          </Champ>
          <Champ libelle="Rôle dans ce projet">
            <select className={SAISIE} onChange={e => setRole(e.target.value)} value={role}>
              <option value="">Choisir…</option>
              {roles.map(r => (
                <option key={r.id} value={r.id}>
                  {r.nom}
                  {nature === 'agent' && prevus.has(r.id) ? ' ★' : ''}
                </option>
              ))}
            </select>
          </Champ>
        </div>
        <Button
          className="mt-2"
          disabled={!membre.trim() || !role}
          onClick={() => {
            agir(() => projetsApi.ajouterMembre(fiche.id, { membre_id: membre.trim(), nature, role_id: role }))
            setMembre('')
          }}
          size="sm"
        >
          Ajouter
        </Button>
        <p className="mt-1 text-muted-foreground">★ rôle prévu pour ce type de projet.</p>
      </Section>
    </div>
  )
}

function Cahier({ agir, fiche }: { agir: (a: () => Promise<unknown>) => void; fiche: ProjetFiche }) {
  const brouillon = fiche.versions.find(v => v.statut === 'brouillon')
  const enVigueur = fiche.versions.find(v => v.statut === 'en_vigueur')

  return (
    <div className="space-y-4">
      <Section titre={enVigueur ? `Cahier en vigueur (version ${enVigueur.version})` : 'Pas encore de cahier validé'}>
        <ul className="space-y-1">
          {fiche.exigences.map(e => (
            <li key={e.numero}>
              <span className="mr-2 font-mono text-muted-foreground">{e.numero}</span>
              <span className="font-medium">{e.titre}</span>
              {e.texte ? <p className="text-muted-foreground">{e.texte}</p> : null}
            </li>
          ))}
        </ul>
      </Section>
      {brouillon ? (
        <Section titre={`Version ${brouillon.version} en attente de validation`}>
          <ul className="list-disc pl-5 text-muted-foreground">
            {fiche.brouillon.map(e => (
              <li key={e.numero}>
                {e.numero} — {e.titre}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <Button onClick={() => agir(() => projetsApi.deciderVersion(fiche.id, brouillon.version, true))} size="sm">
              Valider
            </Button>
            <Button
              onClick={() => agir(() => projetsApi.deciderVersion(fiche.id, brouillon.version, false))}
              size="sm"
              variant="ghost"
            >
              Refuser
            </Button>
          </div>
        </Section>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Une nouvelle version complète se propose dans Mbiling Web ; un changement du client passe par Amendements.
      </p>
    </div>
  )
}

function Amendements({ agir, fiche }: { agir: (a: () => Promise<unknown>) => void; fiche: ProjetFiche }) {
  const [texte, setTexte] = useState('')
  const [changements, setChangements] = useState<Record<string, string>>({})

  return (
    <div className="space-y-4">
      <Section titre="Nouvel amendement">
        <p className="mb-1 text-muted-foreground">
          Le client change d'avis ? Décrivez-le. Mbiling analyse l'impact, un humain décide, puis les tâches sont
          replanifiées sans casser le travail déjà validé.
        </p>
        <textarea className={cn(SAISIE, 'h-20')} onChange={e => setTexte(e.target.value)} value={texte} />
        <Button
          className="mt-2"
          disabled={!texte.trim()}
          onClick={() => {
            agir(() => projetsApi.deposerAmendement(fiche.id, texte))
            setTexte('')
          }}
          size="sm"
        >
          Déposer
        </Button>
      </Section>
      <Section titre="Amendements du client">
        {fiche.amendements.length === 0 ? <p className="text-muted-foreground">Aucun amendement.</p> : null}
        <ul className="space-y-3">
          {[...fiche.amendements].reverse().map(a => (
            <li className="space-y-1" key={a.id}>
              <div className="flex justify-between gap-2">
                <span>{a.texte}</span>
                <span className="whitespace-nowrap text-muted-foreground">{ETATS_AMENDEMENT[a.statut] ?? a.statut}</span>
              </div>
              {a.analyse?.plan?.length ? (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {a.analyse.plan.map((op, i) => (
                    <li key={i}>
                      {OPERATIONS[op.op] ?? op.op} {op.tache_id || (op.numeros ?? []).join(', ')} — {op.raison}
                    </li>
                  ))}
                </ul>
              ) : null}
              {a.statut === 'soumis' ? (
                <>
                  <textarea
                    className={cn(SAISIE, 'h-16 font-mono')}
                    onChange={e => setChangements({ ...changements, [a.id]: e.target.value })}
                    placeholder={'+ E5 | Export PDF\n~ E2 | Connexion par SMS\n- E3'}
                    value={changements[a.id] ?? ''}
                  />
                  <Button
                    disabled={!(changements[a.id] ?? '').trim()}
                    onClick={() =>
                      agir(() => projetsApi.analyserAmendement(a.id, lireChangements(changements[a.id] ?? '')))
                    }
                    size="xs"
                    variant="outline"
                  >
                    Analyser l'impact
                  </Button>
                </>
              ) : null}
              {a.statut === 'analyse' ? (
                <div className="flex gap-2">
                  <Button onClick={() => agir(() => projetsApi.deciderAmendement(a.id, true))} size="xs">
                    Accepter
                  </Button>
                  <Button onClick={() => agir(() => projetsApi.deciderAmendement(a.id, false))} size="xs" variant="ghost">
                    Refuser
                  </Button>
                </div>
              ) : null}
              {a.statut === 'accepte' ? (
                <Button onClick={() => agir(() => projetsApi.replanifier(a.id))} size="xs">
                  Replanifier les tâches
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}

function Groupes({
  agir,
  catalogue,
  fiche
}: {
  agir: (a: () => Promise<unknown>) => void
  catalogue: ProjetsCatalogue
  fiche: ProjetFiche
}) {
  const [disponibles, setDisponibles] = useState<ProjetGroupeDisponible[]>([])
  const [lien, setLien] = useState({ room_id: '', type_groupe: 'projet', animateur: '', objectif: '', critere_fin: '' })

  useEffect(() => {
    projetsApi
      .groupesDisponibles()
      .then(r => setDisponibles(r.groupes))
      .catch(() => setDisponibles([]))
  }, [fiche.groupes.length])

  const libres = disponibles.filter(g => !g.projet_id || g.projet_id === fiche.id)
  const choisi = disponibles.find(g => g.room_id === lien.room_id)
  const nomSalle = (room: string) => disponibles.find(g => g.room_id === room)?.nom ?? room
  const nomType = (type: string) => catalogue.types_groupe.find(t => t.id === type)?.nom ?? type
  const changer = (cle: keyof typeof lien) => (e: { target: { value: string } }) =>
    setLien({ ...lien, [cle]: e.target.value })

  return (
    <div className="space-y-4">
      <Section titre={`Groupes du projet (${fiche.groupes.length})`}>
        {fiche.groupes.length === 0 ? <p className="text-muted-foreground">Aucun groupe rattaché.</p> : null}
        <ul className="space-y-2">
          {fiche.groupes.map(g => (
            <li key={g.room_id}>
              <span className="font-medium">{nomSalle(g.room_id)}</span>
              <span className="ml-2 text-muted-foreground">{nomType(g.type_groupe)}</span>
              {g.animateur ? <span className="ml-2 text-muted-foreground">animé par @{g.animateur}</span> : null}
              {g.objectif ? <p className="text-muted-foreground">Résultat attendu : {g.objectif}</p> : null}
              {g.critere_fin ? <p className="text-muted-foreground">Terminé quand : {g.critere_fin}</p> : null}
            </li>
          ))}
        </ul>
      </Section>
      <Section titre="Rattacher un groupe">
        <p className="mb-1 text-muted-foreground">
          Le groupe reçoit aussitôt sa charte : chaque agent y lit son rôle, le résultat attendu, le critère de fin,
          le carnet du projet et la méthode de travail.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Champ libelle="Groupe">
            <select className={SAISIE} onChange={changer('room_id')} value={lien.room_id}>
              <option value="">Choisir…</option>
              {libres.map(g => (
                <option key={g.room_id} value={g.room_id}>
                  {g.nom || g.room_id}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Type de groupe">
            <select className={SAISIE} onChange={changer('type_groupe')} value={lien.type_groupe}>
              {catalogue.types_groupe.map(t => (
                <option key={t.id} value={t.id}>
                  {t.nom}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Animateur">
            <select className={SAISIE} onChange={changer('animateur')} value={lien.animateur}>
              <option value="">Aucun</option>
              {(choisi?.membres ?? []).map(m => (
                <option key={m} value={m}>
                  @{m}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Résultat attendu de ce groupe">
            <input className={SAISIE} onChange={changer('objectif')} value={lien.objectif} />
          </Champ>
          <Champ libelle="Terminé quand (vide : critère du type)">
            <input className={SAISIE} onChange={changer('critere_fin')} value={lien.critere_fin} />
          </Champ>
        </div>
        <Button
          className="mt-2"
          disabled={!lien.room_id}
          onClick={() => agir(() => projetsApi.lierGroupe(fiche.id, lien))}
          size="sm"
        >
          Rattacher et publier la charte
        </Button>
      </Section>
    </div>
  )
}

const LECTURES: Record<string, string> = {
  texte: 'lu par les agents',
  image: 'image',
  non_lu: 'format non lu',
  erreur: 'texte non extrait'
}

function taille(octets: number): string {
  if (octets < 1024) {
    return `${octets} o`
  }

  return octets < 1024 * 1024 ? `${Math.round(octets / 1024)} Ko` : `${(octets / 1024 / 1024).toFixed(1)} Mo`
}

function Documents({ agir, fiche }: { agir: (a: () => Promise<unknown>) => void; fiche: ProjetFiche }) {
  const [fichiers, setFichiers] = useState<File[]>([])
  const [categorie, setCategorie] = useState('')
  const [description, setDescription] = useState('')
  const [saisie, setSaisie] = useState(0)
  const [ouvert, setOuvert] = useState<null | ProjetDocumentTexte>(null)

  const deposer = () =>
    agir(async () => {
      for (const f of fichiers) {
        await projetsApi.deposerDocument(fiche.id, {
          nom: f.name,
          contenu_base64: await encoderFichier(f),
          categorie,
          description
        })
      }

      setFichiers([])
      setDescription('')
      setSaisie(n => n + 1)
    })

  const lireSuite = (debut: number) =>
    ouvert &&
    projetsApi.lireDocument(ouvert.id, debut).then(suite => setOuvert({ ...suite, texte: ouvert.texte + suite.texte }))

  return (
    <div className="space-y-4">
      <Section titre={`Bibliothèque (${fiche.documents.length})`}>
        {fiche.documents.length === 0 ? (
          <p className="text-muted-foreground">Aucun document. Déposez le cahier des charges, les maquettes, les pièces du client…</p>
        ) : null}
        <ul className="space-y-2">
          {fiche.documents.map(d => (
            <li className="flex items-start justify-between gap-2" key={d.id}>
              <div className="min-w-0">
                <span className="font-medium">{d.nom}</span>
                {d.version > 1 ? <span className="ml-1.5 text-muted-foreground">v{d.version}</span> : null}
                <p className="text-muted-foreground">
                  {[d.categorie, taille(d.taille), LECTURES[d.lecture] ?? d.lecture].filter(Boolean).join(' · ')}
                </p>
                {d.apercu ? <p className="truncate text-muted-foreground/80">{d.apercu}</p> : null}
              </div>
              <div className="flex shrink-0 gap-1">
                {d.lecture === 'texte' ? (
                  <Button
                    onClick={() => agir(() => projetsApi.lireDocument(d.id).then(setOuvert))}
                    size="xs"
                    variant="ghost"
                  >
                    Lire
                  </Button>
                ) : null}
                <Button onClick={() => agir(() => projetsApi.retirerDocument(d.id))} size="xs" variant="ghost">
                  Retirer
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Section>
      {ouvert ? (
        <Section
          action={
            <Button onClick={() => setOuvert(null)} size="xs" variant="ghost">
              Fermer
            </Button>
          }
          titre={`Texte de ${ouvert.nom}`}
        >
          <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap font-sans">{ouvert.texte}</pre>
          {ouvert.suite !== null ? (
            <Button className="mt-1" onClick={() => lireSuite(ouvert.suite ?? 0)} size="xs" variant="outline">
              Lire la suite
            </Button>
          ) : null}
        </Section>
      ) : null}
      <Section titre="Déposer des documents">
        <p className="mb-1 text-muted-foreground">
          Les agents du projet voient la liste dans leur carnet et lisent le texte des fichiers pour citer leurs
          sources. Un fichier du même nom crée une nouvelle version sans effacer l'ancienne.
        </p>
        <input
          className="text-xs"
          key={saisie}
          multiple
          onChange={e => setFichiers(Array.from(e.target.files ?? []))}
          type="file"
        />
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Champ libelle="Catégorie">
            <input className={SAISIE} list="projets-categories-desktop" onChange={e => setCategorie(e.target.value)} value={categorie} />
            <datalist id="projets-categories-desktop">
              {fiche.categories_documents.map(c => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Champ>
          <Champ libelle="Description (facultatif)">
            <input className={SAISIE} onChange={e => setDescription(e.target.value)} value={description} />
          </Champ>
        </div>
        <Button className="mt-2" disabled={fichiers.length === 0} onClick={deposer} size="sm">
          Déposer{fichiers.length > 1 ? ` ${fichiers.length} fichiers` : ''}
        </Button>
      </Section>
    </div>
  )
}

// ------------------------------------------------------------------------------------------- vue

interface ProjetsViewProps {
  onClose: () => void
}

export function ProjetsView({ onClose }: ProjetsViewProps) {
  const [catalogue, setCatalogue] = useState<null | ProjetsCatalogue>(null)
  const [projets, setProjets] = useState<ProjetResume[]>([])
  const [choisi, setChoisi] = useState<string>('')
  const [fiche, setFiche] = useState<null | ProjetFiche>(null)
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState(false)

  const charger = useCallback(async () => {
    try {
      const [cat, vue] = await Promise.all([projetsApi.catalogue(), projetsApi.portefeuille()])
      setCatalogue(cat)
      setProjets(vue.projets)
      setErreur('')
    } catch (e) {
      setErreur(erreurLisible(e))
    }
  }, [])

  const chargerFiche = useCallback(async (projet: string) => {
    if (!projet) {
      setFiche(null)

      return
    }

    try {
      setFiche(await projetsApi.fiche(projet))
    } catch (e) {
      setErreur(erreurLisible(e))
    }
  }, [])

  useEffect(() => {
    void charger()
  }, [charger])

  useEffect(() => {
    void chargerFiche(choisi)
  }, [choisi, chargerFiche])

  const agir = (action: () => Promise<unknown>) => {
    setOccupe(true)
    setErreur('')
    action()
      .then(() => Promise.all([chargerFiche(choisi), charger()]))
      .catch(e => setErreur(erreurLisible(e)))
      .finally(() => setOccupe(false))
  }

  return (
    <Panel closeLabel="Fermer les projets" onClose={onClose}>
      <PanelHeader
        actions={
          <Button onClick={() => setChoisi('')} size="sm" variant="outline">
            Nouveau projet
          </Button>
        }
        subtitle={occupe ? 'Mise à jour…' : 'Projets de la cellule : équipe, cahier des charges, amendements, groupes'}
        title="Projets"
      />
      {erreur ? <p className="mb-2 text-xs text-red-500">{erreur}</p> : null}
      {!catalogue ? (
        <PanelEmpty description={erreur || 'Chargement des projets…'} title="Projets" />
      ) : (
        <PanelBody>
          <PanelList>
            {projets.length === 0 ? <p className="px-2 py-1 text-xs text-muted-foreground">Aucun projet.</p> : null}
            {projets.map(p => (
              <PanelListRow
                active={p.id === choisi}
                dotClassName={SANTES[p.sante]?.point}
                key={p.id}
                meta={p.actions_en_retard ? `${p.actions_en_retard} en retard` : undefined}
                onSelect={() => setChoisi(p.id)}
                title={p.nom}
              />
            ))}
          </PanelList>
          <PanelDetail>
            {choisi && fiche ? (
              <Fiche agir={agir} catalogue={catalogue} fiche={fiche} />
            ) : (
              <NouveauProjet
                catalogue={catalogue}
                cree={id => {
                  void charger()
                  setChoisi(id)
                }}
              />
            )}
          </PanelDetail>
        </PanelBody>
      )}
    </Panel>
  )
}
