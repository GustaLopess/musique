---
name: musique-daw-ui
description: >-
  Especialista na interface da DAW do Musique (Piano Roll, Channel Rack, Bateria,
  Virtual MIDI Keyboard Alt+B, menus estilo REAPER e temas/paletas).
  Ative ao alterar frontend/studio_pro.js ou layout visual da DAW em index.html/styles.css.
---

# Mini-Funcionário: Especialista em UI da DAW & Piano Roll (`musique-daw-ui`)

## Arquivos sob sua responsabilidade
- `frontend/studio_pro.js`
- Seções da DAW, menus REAPER (`#daw-reaper-menubar`), Channel Rack (`#dock-pane-rack`), Piano Roll (`#dock-pane-pianoroll`), Virtual MIDI Keyboard (`#daw-virtual-midi-kb`) e modal `#modal-add-vsti` em `frontend/index.html` e `frontend/styles.css`.

## Diretrizes de Design & Performance
1. **Identidade visual:** mantenha as cores escuras e variáveis CSS do Musique (`--bg`, `--surface`, `--accent`, `--border`).
2. **Fluxo estilo REAPER / FL Studio:** `Insert → Virtual instrument on new track...`, `View → Virtual MIDI Keyboard (Alt+B)`, Channel Rack para trocar VST3 facilmente e Piano Roll minimalista.
3. **Performance 60fps:** nunca gere milhares de `<div>`s para a grade de 128 compassos — use `repeating-linear-gradient` em CSS e `DocumentFragment` para ticks da régua.
4. **Sempre rotear notas ao vivo via `playTrackNote()`** (priorizando `/api/rt/note-on` no motor em tempo real) para não cair no piano interno quando houver VST3 selecionado.
5. **Responsividade:** use `100dvh`, `min-height: 0` e `overflow: auto` nas janelas flutuantes para nada ser cortado na parte inferior.
