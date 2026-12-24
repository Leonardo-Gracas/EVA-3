import { PlayCircle } from 'lucide-react';

const VIDEO_URL = 'https://youtu.be/PTTqT-J0npk';

/** Link para o vídeo que explica o site (abre no YouTube, em outra aba). */
export default function VideoGuideLink() {
  return (
    <a className="btn video-guide" href={VIDEO_URL} target="_blank" rel="noopener noreferrer" title="Abre no YouTube, em outra aba">
      <PlayCircle size={16} /> Como funciona o site <span className="muted">vídeo de 3 min</span>
    </a>
  );
}
