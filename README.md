# Musique

**Estúdio de áudio local para Windows e navegador (PWA)** — baixe áudios/vídeos, separe instrumentos com Inteligência Artificial, edite em uma **Mini-DAW multitrack** e exporte projetos prontos para as principais DAWs do mercado.

![Versão](https://img.shields.io/badge/vers%C3%A3o-v4.6.0-111111?style=flat-square)
![Plataforma](https://img.shields.io/badge/plataforma-Windows%20%7C%20Web%20(PWA)-0078D4?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-2ea44f?style=flat-square)

---

## Principais Recursos

### Downloads e Conversão
- Baixe e converta áudios/vídeos do **YouTube** e **Instagram** (incluindo Reels e playlists) em **MP3** (`128`, `192` ou `320 kbps`) ou **MP4** (melhor qualidade, `1080p`, `720p`, `480p` ou `360p`).
- Recorte por tempo (`início` / `fim`) e metadados embutidos automaticamente.
- Player flutuante integrado com fila, repetição e controle de volume.

### Separação de Faixas com IA
- **Demucs** com aceleração por **GPU NVIDIA (CUDA)** (detecção automática de `cu128`, `cu124`, `cu121` e `cu118`) ou fallback para **CPU**.
- **BS-RoFormer SW** para separação de 6 faixas em qualidade estúdio.
- Modos disponíveis:
  - **6 Faixas:** Voz, Bateria, Baixo, Teclado / Piano, Guitarra / Violão e Outros.
  - **4 Faixas (`htdemucs_ft`, `htdemucs`, `mdx_extra`):** Voz, Bateria, Baixo e Outros.
  - **2 Faixas:** Voz + Playback, ou isolar Guitarra, Teclado/Piano, Bateria ou Baixo.
- Escolha em qual disco instalar o motor de IA e os modelos (ideal para poupar espaço no `C:`).

### Mini-DAW Multitrack
- Waveforms individuais, controle de volume, Pan (`L/R`), Mute (`M`), Solo (`S`) e medidor VU estéreo L/R.
- **Equalizador:** 5 bandas no Master + 3 bandas individuais por faixa (`E`).
- **Pitch e BPM ao vivo:** ajuste de tom instantâneo (WSOLA) e processamento de alta qualidade via Rubber Band, com detecção automática de **Tom (HPCP + círculo do tom)** e **BPM**.
- **Loop A–B** e **renderização final** em MP3 (320 kbps) ou WAV (PCM 16-bit).

### Exportação Multi-DAW
Exporte suas sessões diretamente para o seu software de produção favorito:
- **REAPER (`.RPP`)** — projeto nativo pronto com volumes, pan, mudo/solo, cores, BPM e pasta `Audio/`.
- **FL Studio** — stems WAV 44.1 kHz alinhados + `_TempoMap.mid` (BPM/4/4) + guia passo a passo.
- **Ableton Live** — stems WAV 44.1 kHz + `_TempoMap.mid` + guia para Arrangement View.
- **Logic Pro / GarageBand** — stems WAV 44.1 kHz + `_TempoMap.mid` + guia de importação.
- **DAWproject (`.dawproject`)** — formato aberto universal para **Studio One 6/7**, **Bitwig Studio 5+** e **Cubase 14+**.
- **Cubase / Pro Tools / Outras DAWs** — pacote profissional WAV 44.1 kHz PCM 16-bit + mapa MIDI + ficha técnica da mix.
- Opção de **renderizar EQ, Tom e BPM diretamente nos áudios** antes de exportar.

### Experiência Nativa no Windows (v4.6.0)
- **Bandeja do Windows (System Tray):** ao clicar no `X`, o Musique continua rodando discretamente ao lado do relógio e otimiza a memória RAM automaticamente. Clique com o botão direito no ícone da bandeja para abrir, abrir no navegador, acessar Downloads, otimizar RAM ou sair de vez.
- **Menu de Contexto estilo Windows (`⋯` / botão direito):** clique com o botão direito em downloads, projetos, faixas da DAW, itens da nuvem ou áreas vazias para acessar ações rápidas, submenus de separação/exportação e a janela de **Propriedades**.
- **Baixo consumo em segundo plano:** carregamento sob demanda do `yt-dlp`, pausa de animações quando oculto e liberação automática de buffers/RAM ociosa.
- **Correção nativa do Explorer:** abre exatamente a pasta e destaca o arquivo exportado via API Win32 (`SHOpenFolderAndSelectItems`).
- **Temas personalizáveis:** modo escuro/claro, 6 paletas de cores e tema natalino opcional.
- **Modo Celular (Wi-Fi + QR Code / PWA):** acesse e controle sua biblioteca direto pelo smartphone na mesma rede.
- **Atualizações automáticas (OTA)** direto do repositório oficial.

---

## Como Instalar e Usar

### Opção 1 — Instalador Windows (Recomendado)
1. Baixe a última versão do **`Musique-Setup.exe`** na aba **[Releases](https://github.com/GustaLopess/musique/releases/latest)**.
2. Execute o instalador e abra o **Musique** pelo atalho na Área de Trabalho ou Menu Iniciar.
3. *(Opcional)* Na aba **Config**, instale o motor de IA (**CPU** ou **GPU NVIDIA CUDA**) no disco de sua preferência.

### Opção 2 — Executar pelo Código-Fonte
**Pré-requisitos:** Python `3.11+` e `FFmpeg` disponíveis no `PATH` (ou em `bin/`).

```powershell
git clone https://github.com/GustaLopess/musique.git
cd musique
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python run.py
```

Para habilitar separação por IA localmente:
```powershell
pip install -r requirements-ai.txt
```

Para abrir diretamente no navegador padrão (sem janela desktop):
```powershell
python run.py --browser
```

### Opção 3 — Deploy em Nuvem (Docker / Render)
O projeto inclui `Dockerfile`, `requirements-cloud.txt` e `render.yaml` prontos para rodar a versão web leve (downloads, conversão e biblioteca):

```bash
docker build -t musique .
docker run -p 8000:8000 musique
```

> **Nota:** No plano gratuito de plataformas como Render, o disco do container é temporário (reinicia ao hibernar) e não inclui GPU/PyTorch para separação local por IA.

---

## Dicas e Atalhos

| Ação | Como fazer |
| :--- | :--- |
| **Menu rápido de qualquer item** | Clique com o botão direito ou no botão **`⋯`** |
| **Ver caminho / detalhes do arquivo** | Botão direito → **Propriedades** |
| **Exportar direto para outra DAW** | Botão direito no projeto → **Exportar para DAW** (ou botão **Exportar** dentro da DAW) |
| **Minimizar para a bandeja** | Clique no **`X`** da janela (sai completamente pelo menu do ícone ao lado do relógio) |
| **Liberar memória RAM** | Menu da bandeja ou botão direito no app → **Otimizar Memória (RAM)** |
| **Tocar / Pausar na DAW** | Barra de espaço |
| **Resetar fader / pan / EQ** | Duplo clique no controle ou pelo menu de contexto |

---

## Estrutura do Projeto

```text
musique/
├── backend/
│   ├── app.py          # API FastAPI, biblioteca, exportação e otimização de RAM
│   ├── config.py       # Caminhos, configurações, detecção de FFmpeg e GPU
│   ├── daw_export.py   # Exportação multi-DAW (MIDI tempo map, .dawproject, guias)
│   ├── jobs.py         # Controle de tarefas em segundo plano
│   ├── separator.py    # Integração com Demucs e BS-RoFormer SW
│   ├── tray.py         # Ícone nativo na bandeja do Windows (Win32 ctypes)
│   └── youtube.py      # Download/análise via yt-dlp (carregamento sob demanda)
├── frontend/           # Interface web/PWA, Mini-DAW, menus de contexto e temas
├── installer/          # Scripts do instalador Windows (Inno Setup + launcher .exe)
├── Dockerfile          # Imagem Docker leve para nuvem
├── render.yaml         # Configuração pronta para deploy no Render
├── run.py              # Ponto de entrada desktop (pywebview + bandeja)
└── LICENSE             # Licença MIT
```

---

## Solução de Problemas

- **Erro ao baixar vídeos ou links:** clique em **Atualizar yt-dlp** na aba **Versão** ou rode:
  ```powershell
  pip install --no-cache-dir -U yt-dlp
  ```
- **Posts/Reels restritos no Instagram:** se necessário, exporte um arquivo `cookies.txt` do seu navegador e salve na pasta raiz do aplicativo.
- **Primeira separação por IA mais lenta:** na primeira vez, o modelo escolhido é baixado uma única vez e salvo em cache local para reutilização.
- **GPU NVIDIA não detectada:** verifique se o driver NVIDIA está atualizado; o aplicativo continua funcionando normalmente no modo CPU.

---

## Aviso Legal e Direitos Autorais

O **Musique** é uma ferramenta de propósito geral voltada para **uso pessoal, estudo musical, produção própria e processamento de arquivos autorizados**.

- O usuário é inteiramente responsável por respeitar os **Termos de Serviço** de plataformas de terceiros e a **legislação de direitos autorais** aplicável em seu país.
- **Não** utilize este software para baixar, hospedar, redistribuir ou comercializar conteúdo protegido por direitos autorais sem autorização expressa do titular.
- Ao compartilhar projetos ou áudios na nuvem, envie apenas conteúdos próprios, licenciados ou em domínio público.

---

## Licença

Distribuído sob a licença **[MIT](LICENSE)**. Veja o arquivo `LICENSE` para mais detalhes.
