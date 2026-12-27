# Equipe de Desenvolvimento do Musique (Mini-Funcionários)

Este projeto é dividido em áreas claras para que agentes e desenvolvedores trabalhem em paralelo sem sobrescrever o código uns dos outros.

## Divisão de Responsabilidades
| Mini-Funcionário (Skill) | Área / Arquivos Principais | Foco |
| :--- | :--- | :--- |
| `musique-audio-engine` | `backend/realtime_engine.py`, `backend/vst_daemon.py`, `backend/vst_worker.py`, rotas `/api/rt/*` e `/api/daw/vst/*` | Áudio em tempo real (`sounddevice`), VST3 (`pedalboard`), MIDI nativo Windows (`winmm.dll`) |
| `musique-daw-ui` | `frontend/studio_pro.js`, menus REAPER, Piano Roll, Channel Rack, Virtual MIDI Keyboard (`Alt+B`) | UX estilo REAPER/FL Studio mantendo identidade visual escura do Musique |
| `musique-tracks-rec` | `frontend/app.js` (timeline, clipes, trim, corte `S`, gravação, Arm `●`, Monitor `🎧`, `Ctrl+X/C/V`) | Nunca sobrescrever faixa com áudio ao gravar; manter edição instantânea sem pausar playback |
| `musique-export-cloud` | `backend/daw_export.py`, `frontend/web_shim.js`, `scripts/sync_web_app.py`, `docs/app/` | Exportações (`.rpp`, `.flp`, `.als`), sincronia Web/PWA e comunidade |
| `musique-qa` | Verificação + auto-correção | Testa Python/JS/HTML/IDs/rotas e **já corrige** qualquer erro antes de entregar |
| `musique-ideator` | Produto & inovação | Propõe novas ideias de alto impacto (comparando com REAPER/FL/Ableton/BandLab) |
| `musique-perf` | Performance & estabilidade | 60fps no DOM/Canvas, zero engasgo de áudio, cache VST3 e limpeza de código morto |
| `musique-security` | Segurança & privacidade | Zero chaves vazadas, `safe_resolve()`, proteção XSS e isolamento de plugins VST3 |
| `musique-release` (global) | `version.json`, `installer/Musique.iss`, `frontend/sw.js`, `dist/` | Bump de versão, build ZIP/Setup, commit, push e GitHub Release |

## Regras de Ouro do Time
1. **Nunca mexer fora da sua área** sem avisar ou coordenar com o responsável.
2. **Nunca sobrescrever `C:\Users\Gustavo\AppData\Local\Musique`** durante desenvolvimento/testes.
3. **Sempre rodar `musique-qa`** (testar e corrigir) antes de acionar `musique-release`.
4. **Gravação nunca apaga faixa existente** (sempre cria nova faixa se o alvo já tiver áudio).
