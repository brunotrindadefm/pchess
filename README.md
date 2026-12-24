# pchess

**pchess** — Plataforma web mobile-first de puzzles de xadrez ilimitados.

O projeto nasce com foco em velocidade, legibilidade em telas pequenas e prática tática sem barreiras, combinando uma experiência moderna de aplicativo web progressivo (PWA) com análise tática executada diretamente no navegador.

## Modos planejados

- **Ranqueado Ilimitado:** resolução contínua de puzzles com ajuste dinâmico de dificuldade e evolução de rating, sem limites diários.
- **Puzzle Rush / Sobrevivência:** modos de ritmo intenso (contra o relógio ou até errar) para treinar reconhecimento rápido de padrões.
- **Treino por Tema Tático:** prática direcionada por motivos táticos e fases do jogo (garfo, cravada, descoberta, sacrifício, mate em N, finais e mais).
- **Puzzle do Dia:** desafio diário unificado para todos os jogadores, com registro de sequência e revisão da solução.

## Pilares técnicos

- **Mobile-first e PWA:** interface desenhada prioritariamente para uso com uma mão em dispositivos móveis, com adaptação fluida para desktop, instalação como PWA e suporte otimizado de cache.
- **Stockfish no navegador:** revisão pós-puzzle, exploração de variantes e avaliação de lances rodando localmente no cliente via WebAssembly/Web Workers.
- **Base Lichess CC0:** curadoria sobre a base aberta de puzzles do Lichess (licença CC0), processada para carregamento rápido e filtragem eficiente por rating e tema.

## Status do projeto

Repositório em fase inicial de estruturação (arquitetura, identidade visual e prototipação em andamento).

## Créditos de dados

Os puzzles utilizados pelo projeto têm como base o conjunto aberto de puzzles do [Lichess](https://database.lichess.org/#puzzles), disponibilizado sob licença **CC0 1.0 (Domínio Público)**.
