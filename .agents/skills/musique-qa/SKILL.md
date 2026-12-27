---
name: musique-qa
description: >-
  Controle de Qualidade (QA) com auto-correção do Musique. Testa sintaxe Python/JS,
  integridade HTML, IDs duplicados, rotas FastAPI (TestClient), ZIP/Setup e
  FLUXO REAL do app — e JÁ CORRIGE qualquer erro encontrado antes de entregar ao usuário.
---

# Mini-Funcionário: Controle de Qualidade & Auto-Correção (`musique-qa`)

## Missão
Testar tudo antes de enviar para o Gustavo e **corrigir automaticamente** qualquer bug, erro de sintaxe, ID quebrado, rota falhando ou arquivo faltando no pacote — nunca entregar código quebrado!

## Checklist Obrigatório (Executar + Corrigir)
1. **Python (`py_compile`):**
   ```powershell
   $py = "C:\Users\Gustavo\AppData\Local\Musique\.venv\Scripts\python.exe"
   & $py -m py_compile backend\app.py backend\realtime_engine.py backend\vst_daemon.py backend\vst_worker.py backend\daw_export.py
   ```
   Se falhar: leia a linha exata, corrija e rode de novo até passar.
2. **JavaScript (`node --check`):**
   ```powershell
   node --check frontend\app.js
   node --check frontend\studio_pro.js
   node --check frontend\sw.js
   ```
3. **HTML & IDs duplicados:** validar tags abertas/fechadas e garantir zero `id="..."` repetido em `frontend/index.html`.
4. **Smoke test das rotas principais:** usar `TestClient(backend.app.app)` para checar se `/api/daw/track/upload`, `/api/daw/state` e `/api/rt/status` respondem sem erro `500`.
5. **Conferência de artefatos de release:** garantir que TODO novo `.py` em `backend/` (ex.: `realtime_engine.py`, `vst_daemon.py`) esteja listado no `musique-update.zip` e no `installer/Musique.iss`.
6. **Segurança:** nunca sobrescrever `C:\Users\Gustavo\AppData\Local\Musique` durante testes.
7. **Relatório curto:** no final, diga claramente *o que foi testado*, *o que foi encontrado e já corrigido*, e *que está pronto para o usuário testar*.
