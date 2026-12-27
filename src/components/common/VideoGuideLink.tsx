import { PlayCircle } from 'lucide-react';

const VIDEOS = [
  { url: 'https://youtu.be/WadSF8VcLak', label: 'Como jogar', time: 'vídeo de 8 min' },
  { url: 'https://youtu.be/PTTqT-J0npk', label: 'Como funciona o site', time: 'vídeo de 3 min' },
];

/** Links para os vídeos que explicam o sistema e o site (abrem no YouTube, em outra aba). */
export default function VideoGuideLink() {
  return (
    <div className="video-guides">
      {VIDEOS.map((v) => (
        <a key={v.url} className="btn video-guide" href={v.url} target="_blank" rel="noopener noreferrer" title="Abre no YouTube, em outra aba">
          <PlayCircle size={16} /> {v.label} <span className="muted">{v.time}</span>
        </a>
      ))}
    </div>
  );
}
