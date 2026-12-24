# Musique

Aplicativo local leve para Windows que:
- Baixa vídeos/músicas do **YouTube** e **Instagram** (Reels, posts com vídeo) em **MP3** (128, 192 ou 320 kbps) ou **MP4** (melhor qualidade, 1080p, 720p, 480p ou 360p).
- Separa faixas da música usando IA (**Demucs**) com aceleração por GPU NVIDIA (ou CPU automaticamente).
- Permite ouvir, mutar (`M`), solar (`S`), ajustar volume e baixar cada faixa separada em um **mixer multitrack** no navegador.

## Modos de separação disponíveis
- **6 Faixas** (`htdemucs_6s`): Voz, Bateria, Baixo, Teclado / Piano, Guitarra e Outros.
- **4 Faixas** (`htdemucs`): Voz, Bateria, Baixo e Outros.
- **2 Faixas** (`htdemucs`): Voz e Instrumental.

## Como iniciar
1. Dê um duplo clique em `iniciar.bat` (ou execute `D:\video-mp3-env\.venv\Scripts\python.exe run.py` no terminal).
2. O navegador abrirá automaticamente em `http://127.0.0.1:8765`.
3. Feche a janela do terminal (ou pressione `Ctrl+C`) para encerrar.

## Onde ficam os arquivos
- `downloads/` — MP3s e MP4s baixados do YouTube e Instagram.
- `stems/` — Pastas com as faixas separadas (`mp3` 320 kbps ou `wav`).
- `D:\video-mp3-env\` — Ambiente Python/PyTorch (CUDA) e cache dos modelos de IA (`torch_cache`), mantidos no disco `D:` para não ocupar espaço no disco `C:`.

## Solução de problemas
- **Primeira separação demora um pouco mais**: O Demucs baixa o modelo de IA uma única vez (~80–200 MB) em `D:\video-mp3-env\torch_cache` e depois reutiliza do cache local.
- **GPU não detectada**: O app funciona normalmente em modo CPU, apenas levando um pouco mais de tempo na separação.
- **Erro no download do YouTube/Instagram**: Atualize o `yt-dlp` com:
  ```powershell
  D:\video-mp3-env\.venv\Scripts\python.exe -m pip install --no-cache-dir -U yt-dlp
  ```
- **Instagram pedindo login**: Alguns Reels/posts privados ou com restrição exigem autenticação. Se necessário, coloque um arquivo `cookies.txt` exportado do navegador na pasta raiz do projeto (`cookies.txt`) que ele será usado automaticamente.
