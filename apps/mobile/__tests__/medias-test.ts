import { cheminLecture, extraireMedias, genreMedia } from '@/discussion/medias';
import { texteADire } from '@/voix/voix';

describe('fichiers renvoyés par l’agent', () => {
  it('retire les balises MEDIA du texte et liste les fichiers', () => {
    const r = extraireMedias('Voici le graphique :\nMEDIA:/opt/data/cache/images/ventes.png\net le rapport MEDIA:/opt/data/rapport final.pdf.');
    expect(r.medias).toEqual([
      { chemin: '/opt/data/cache/images/ventes.png', nom: 'ventes.png', genre: 'image' },
      { chemin: '/opt/data/rapport final.pdf', nom: 'rapport final.pdf', genre: 'fichier' },
    ]);
    expect(r.texte).toBe('Voici le graphique :\n\net le rapport .');
  });

  it('ignore les exemples dans le code et les doublons', () => {
    const r = extraireMedias('Écrivez `MEDIA:/tmp/a.png` pour envoyer.\n```\nMEDIA:/tmp/b.png\n```\nMEDIA:~/son.mp3 MEDIA:~/son.mp3 [[audio_as_voice]]');
    expect(r.medias).toEqual([{ chemin: '~/son.mp3', nom: 'son.mp3', genre: 'audio' }]);
    expect(r.texte).not.toContain('audio_as_voice');
    expect(r.texte).toContain('`MEDIA:/tmp/a.png`');
  });

  it('laisse un texte sans fichier tel quel', () => {
    expect(extraireMedias('Bonjour')).toEqual({ texte: 'Bonjour', medias: [] });
    expect(extraireMedias('MEDIA: sans chemin').medias).toEqual([]);
  });

  it('classe les fichiers et construit la lecture', () => {
    expect(genreMedia('/a/b.MP4')).toBe('video');
    expect(genreMedia('/a/b.xlsx')).toBe('fichier');
    expect(cheminLecture('/opt/data/a b.png', 'comptable')).toBe('/api/fs/read-data-url?path=%2Fopt%2Fdata%2Fa%20b.png&profile=comptable');
  });

  it('un appel vocal ne lit pas les chemins', () => {
    expect(texteADire('Voilà. MEDIA:/opt/data/x.png')).toBe('Voilà.');
  });
});
