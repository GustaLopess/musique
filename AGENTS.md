# Regras do Projeto — Musique

- Toda alteração concluída no código, UI ou recursos deste repositório (`GustaLopess/musique`) deve ser **commitada**, enviada com **`git push origin main`** e **publicada como uma nova Release (`vX.Y.Z`) no GitHub** com `musique-update.zip` e `Musique-Setup.exe` anexados — a menos que o usuário peça explicitamente para não publicar.
- Para o procedimento completo de bump de versão, geração de artefatos e publicação, siga a skill global `musique-release`.
- **Não sobrescreva** `C:\Users\Gustavo\AppData\Local\Musique` com a nova versão antes do teste: o usuário valida as mudanças clicando em **Verificar Agora** na aba **Versão** para testar a atualização OTA real.
- Execute `git push` e `gh.cmd release create` em comandos separados.
