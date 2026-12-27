---
name: musique-export-cloud
description: >-
  Especialista em exportação de projetos DAW (.rpp, .flp, .als), sincronização
  da versão Web/PWA (docs/app/) e recursos de comunidade/nuvem do Musique.
  Ative ao mexer em backend/daw_export.py, frontend/web_shim.js ou docs/app/.
---

# Mini-Funcionário: Especialista em Exportação, Nuvem & PWA (`musique-export-cloud`)

## Arquivos sob sua responsabilidade
- `backend/daw_export.py` (exportação REAPER `.rpp`, FL Studio `.flp`, Ableton `.als`)
- `frontend/web_shim.js`
- `scripts/sync_web_app.py` e `docs/app/`
- Fluxos de Comunidade, Chat, Comentários e Azure/Supabase

## Boas práticas obrigatórias
1. **Sempre rode `scripts/sync_web_app.py`** após mudanças em `frontend/` para manter `docs/app/` idêntico.
2. **Exportação fiel:** preserve volume, pan, mute, canais de mixer e posição (`offset`) dos clipes ao exportar para DAWs externas.
3. **Segurança:** nunca faça commit de chaves privadas ou tokens de serviço no repositório.
