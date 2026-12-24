import type { ThemeCatalogEntry, ThemeCategoryId } from '@/types';

export interface ThemeCategoryMeta {
  id: ThemeCategoryId;
  namePt: string;
}

export const THEME_CATEGORIES: readonly ThemeCategoryMeta[] = [
  { id: 'tactics', namePt: 'Motivos Táticos' },
  { id: 'mates', namePt: 'Padrões de Mate' },
  { id: 'phases', namePt: 'Fases do Jogo' },
  { id: 'endgames', namePt: 'Finais Específicos' },
  { id: 'goals', namePt: 'Objetivos & Avaliação' },
  { id: 'special', namePt: 'Lances Especiais' },
  { id: 'lengthOrigin', namePt: 'Duração & Origem' },
];

/**
 * Complete catalog of all 73 official Lichess puzzle themes grouped into 7 PT-BR categories.
 */
export const THEME_CATALOG: readonly ThemeCatalogEntry[] = [
  // 1. Tactical Motifs — Motivos Táticos (23)
  { slug: 'attraction', category: 'tactics', namePt: 'Atração', descriptionPt: 'Atrai uma peça ou o rei adversário para uma casa vulnerável.' },
  { slug: 'capturingDefender', category: 'tactics', namePt: 'Eliminar o Defensor', descriptionPt: 'Captura ou remove a peça que sustenta uma defesa crucial.' },
  { slug: 'clearance', category: 'tactics', namePt: 'Liberação', descriptionPt: 'Desocupa uma casa, coluna ou diagonal para outra peça.' },
  { slug: 'collinearMove', category: 'tactics', namePt: 'Lance Colinear', descriptionPt: 'Move uma peça ao longo da mesma linha de ataque para manter pressão.' },
  { slug: 'defensiveMove', category: 'tactics', namePt: 'Lance Defensivo', descriptionPt: 'Encontra o único recurso preciso para salvar a posição.' },
  { slug: 'deflection', category: 'tactics', namePt: 'Desvio', descriptionPt: 'Afasta um defensor sobrecarregado da sua tarefa principal.' },
  { slug: 'discoveredAttack', category: 'tactics', namePt: 'Ataque Descoberto', descriptionPt: 'Move uma peça para revelar o ataque de outra atrás dela.' },
  { slug: 'discoveredCheck', category: 'tactics', namePt: 'Xeque Descoberto', descriptionPt: 'Um ataque descoberto que também aplica xeque ao rei adversário.' },
  { slug: 'doubleCheck', category: 'tactics', namePt: 'Xeque Duplo', descriptionPt: 'Duas peças dão xeque simultaneamente, forçando o rei a se mover.' },
  { slug: 'exposedKing', category: 'tactics', namePt: 'Rei Exposto', descriptionPt: 'Explora um rei sem abrigo de peões ou cercado por peças inimigas.' },
  { slug: 'fork', category: 'tactics', namePt: 'Garfo', descriptionPt: 'Uma única peça ataca dois ou mais alvos ao mesmo tempo.' },
  { slug: 'hangingPiece', category: 'tactics', namePt: 'Peça Pendurada', descriptionPt: 'Captura uma peça desprotegida ou mal defendida.' },
  { slug: 'interference', category: 'tactics', namePt: 'Interferência', descriptionPt: 'Interrompe a linha de comunicação entre duas peças defensoras.' },
  { slug: 'intermezzo', category: 'tactics', namePt: 'Lance Intermediário', descriptionPt: 'Insere uma ameaça urgente antes de concluir a sequência esperada.' },
  { slug: 'kingsideAttack', category: 'tactics', namePt: 'Ataque na Ala do Rei', descriptionPt: 'Ofensiva direta contra o roque ou a ala do rei adversário.' },
  { slug: 'pin', category: 'tactics', namePt: 'Cravada', descriptionPt: 'Imobiliza uma peça alinhada diante do rei ou de outra peça valiosa.' },
  { slug: 'queensideAttack', category: 'tactics', namePt: 'Ataque na Ala da Dama', descriptionPt: 'Pressão e rupturas táticas concentradas na ala da dama.' },
  { slug: 'quietMove', category: 'tactics', namePt: 'Lance Silencioso', descriptionPt: 'Um lance calmo, sem captura ou xeque, que cria ameaças imparáveis.' },
  { slug: 'sacrifice', category: 'tactics', namePt: 'Sacrifício', descriptionPt: 'Entrega material para obter ataque decisivo, mate ou compensação maior.' },
  { slug: 'skewer', category: 'tactics', namePt: 'Espeto', descriptionPt: 'Ataca uma peça valiosa forçando-a a sair e expondo outra atrás.' },
  { slug: 'trappedPiece', category: 'tactics', namePt: 'Peça Presa', descriptionPt: 'Cerca uma peça inimiga até que ela não tenha casas seguras.' },
  { slug: 'xRayAttack', category: 'tactics', namePt: 'Raio-X', descriptionPt: 'Ameaça ou defende através de uma peça adversária na mesma linha.' },
  { slug: 'zugzwang', category: 'tactics', namePt: 'Zugzwang', descriptionPt: 'Qualquer lance disponível piora fatalmente a posição do oponente.' },

  // 2. Checkmate Patterns — Padrões de Mate (25)
  { slug: 'anastasiaMate', category: 'mates', namePt: 'Mate de Anastásia', descriptionPt: 'Cavalo e torre combinam para dar mate no rei preso na coluna lateral.' },
  { slug: 'arabianMate', category: 'mates', namePt: 'Mate Árabe', descriptionPt: 'Torre apoiada por cavalo dá mate ao rei adversário no canto.' },
  { slug: 'backRankMate', category: 'mates', namePt: 'Mate do Corredor', descriptionPt: 'Mate na oitava ou primeira fileira com o rei bloqueado pelos próprios peões.' },
  { slug: 'balestraMate', category: 'mates', namePt: 'Mate Balestra', descriptionPt: 'Dama e bispo coordenam diagonais para dar mate no rei encurralado.' },
  { slug: 'blindSwineMate', category: 'mates', namePt: 'Mate dos Porcos Cegos', descriptionPt: 'Duas torres dobradas na sétima fileira dão mate ao rei adversário.' },
  { slug: 'bodenMate', category: 'mates', namePt: 'Mate de Boden', descriptionPt: 'Dois bispos em diagonais cruzadas cercam e dão mate ao rei.' },
  { slug: 'cornerMate', category: 'mates', namePt: 'Mate no Canto', descriptionPt: 'Rei confinado no canto recebe mate de peça pesada com apoio menor.' },
  { slug: 'doubleBishopMate', category: 'mates', namePt: 'Mate dos Dois Bispos', descriptionPt: 'Dois bispos paralelos impedem a fuga e selam o xeque-mate.' },
  { slug: 'dovetailMate', category: 'mates', namePt: 'Mate Cauda de Pomba', descriptionPt: 'A dama dá mate encostada no rei cujas fugas diagonais estão bloqueadas.' },
  { slug: 'epauletteMate', category: 'mates', namePt: 'Mate da Dragona', descriptionPt: 'O rei é freado por duas peças amigas nos lados e recebe mate frontal.' },
  { slug: 'hookMate', category: 'mates', namePt: 'Mate do Gancho', descriptionPt: 'Torre, cavalo e peão formam uma rede de mate junto à borda.' },
  { slug: 'killBoxMate', category: 'mates', namePt: 'Mate da Caixa', descriptionPt: 'Torre e dama fecham um retângulo de casas sem saída ao redor do rei.' },
  { slug: 'mate', category: 'mates', namePt: 'Xeque-Mate', descriptionPt: 'Qualquer padrão que leve ao xeque-mate forçado.' },
  { slug: 'mateIn1', category: 'mates', namePt: 'Mate em 1', descriptionPt: 'Xeque-mate imediato em apenas um lance.' },
  { slug: 'mateIn2', category: 'mates', namePt: 'Mate em 2', descriptionPt: 'Sequência forçada de xeque-mate em dois lances.' },
  { slug: 'mateIn3', category: 'mates', namePt: 'Mate em 3', descriptionPt: 'Sequência forçada de xeque-mate em três lances.' },
  { slug: 'mateIn4', category: 'mates', namePt: 'Mate em 4', descriptionPt: 'Sequência forçada de xeque-mate em quatro lances.' },
  { slug: 'mateIn5', category: 'mates', namePt: 'Mate em 5+', descriptionPt: 'Rede longa de xeque-mate forçado em cinco ou mais lances.' },
  { slug: 'morphysMate', category: 'mates', namePt: 'Mate de Morphy', descriptionPt: 'Bispo em diagonal aberta e torre na coluna lateral dão mate no canto.' },
  { slug: 'operaMate', category: 'mates', namePt: 'Mate da Ópera', descriptionPt: 'Torre dá mate na fileira do fundo com apoio de um bispo em diagonal.' },
  { slug: 'pillsburysMate', category: 'mates', namePt: 'Mate de Pillsbury', descriptionPt: 'Torre na coluna g ou h com bispo controlando as fugas do rei.' },
  { slug: 'smotheredMate', category: 'mates', namePt: 'Mate Afogado', descriptionPt: 'Cavalo dá mate ao rei completamente cercado pelas próprias peças.' },
  { slug: 'swallowstailMate', category: 'mates', namePt: 'Mate Cauda de Andorinha', descriptionPt: 'Dama protegida dá mate no rei com fugas traseiras bloqueadas.' },
  { slug: 'triangleMate', category: 'mates', namePt: 'Mate do Triângulo', descriptionPt: 'Dama e torre formam um triângulo de cerco contra o rei.' },
  { slug: 'vukovicMate', category: 'mates', namePt: 'Mate de Vuković', descriptionPt: 'Torre apoiada por peão ou rei, em conjunto com cavalo, dá mate na borda.' },

  // 3. Game Phases — Fases do Jogo (3)
  { slug: 'opening', category: 'phases', namePt: 'Abertura', descriptionPt: 'Puzzles táticos surgidos ainda nas primeiras fases da partida.' },
  { slug: 'middlegame', category: 'phases', namePt: 'Meio-Jogo', descriptionPt: 'Combinações complexas no coração estratégico e tático da partida.' },
  { slug: 'endgame', category: 'phases', namePt: 'Final', descriptionPt: 'Cálculo preciso com poucas peças restantes no tabuleiro.' },

  // 4. Specific Endgames — Finais Específicos (6)
  { slug: 'bishopEndgame', category: 'endgames', namePt: 'Final de Bispos', descriptionPt: 'Técnica e tática em finais conduzidos por bispos.' },
  { slug: 'knightEndgame', category: 'endgames', namePt: 'Final de Cavalos', descriptionPt: 'Manobras e saltos decisivos em finais de cavalos.' },
  { slug: 'pawnEndgame', category: 'endgames', namePt: 'Final de Peões', descriptionPt: 'Oposição, triangulação e corridas de promoção em finais puros de peões.' },
  { slug: 'queenEndgame', category: 'endgames', namePt: 'Final de Damas', descriptionPt: 'Xeques perpétuos, garfos e promoções em finais de damas.' },
  { slug: 'queenRookEndgame', category: 'endgames', namePt: 'Final de Dama e Torre', descriptionPt: 'Coordenação pesada entre dama e torre na reta final.' },
  { slug: 'rookEndgame', category: 'endgames', namePt: 'Final de Torres', descriptionPt: 'Posições ativas, pontes e cortes de rei nos finais de torres.' },

  // 5. Goals & Evaluation — Objetivos & Avaliação (5)
  { slug: 'advancedPawn', category: 'goals', namePt: 'Peão Avançado', descriptionPt: 'Um peão próximo da promoção torna-se o protagonista tático.' },
  { slug: 'advantage', category: 'goals', namePt: 'Vantagem', descriptionPt: 'Converte a posição em uma vantagem clara e mensurável.' },
  { slug: 'attackingF2F7', category: 'goals', namePt: 'Ataque em f2/f7', descriptionPt: 'Explora as casas mais frágeis da abertura ao redor do rei.' },
  { slug: 'crushing', category: 'goals', namePt: 'Vantagem Decisiva', descriptionPt: 'Atinge uma vantagem esmagadora que decide a partida.' },
  { slug: 'equality', category: 'goals', namePt: 'Igualdade', descriptionPt: 'Encontra a sequência que neutraliza o perigo e iguala o jogo.' },

  // 6. Special Moves — Lances Especiais (4)
  { slug: 'castling', category: 'special', namePt: 'Roque', descriptionPt: 'Usa o roque ou pune o adversário em relação a ele.' },
  { slug: 'enPassant', category: 'special', namePt: 'En Passant', descriptionPt: 'Captura especial de peão essencial para resolver o puzzle.' },
  { slug: 'promotion', category: 'special', namePt: 'Promoção', descriptionPt: 'Coroa um peão na última fileira para obter vantagem ou mate.' },
  { slug: 'underPromotion', category: 'special', namePt: 'Subpromoção', descriptionPt: 'Promove para cavalo, torre ou bispo em vez de dama.' },

  // 7. Length & Origin — Duração & Origem (7)
  { slug: 'oneMove', category: 'lengthOrigin', namePt: '1 Lance', descriptionPt: 'Puzzles diretos resolvidos em apenas um lance.' },
  { slug: 'short', category: 'lengthOrigin', namePt: 'Curto — 2 lances', descriptionPt: 'Combinações ágeis que exigem dois lances precisos.' },
  { slug: 'long', category: 'lengthOrigin', namePt: 'Longo — 3 lances', descriptionPt: 'Sequências de cálculo mais fundo com três lances.' },
  { slug: 'veryLong', category: 'lengthOrigin', namePt: 'Muito Longo — 4+ lances', descriptionPt: 'Linhas longas que testam visualização e resistência.' },
  { slug: 'master', category: 'lengthOrigin', namePt: 'Partida de Mestre', descriptionPt: 'Puzzles retirados de partidas disputadas por mestres.' },
  { slug: 'masterVsMaster', category: 'lengthOrigin', namePt: 'Mestre vs. Mestre', descriptionPt: 'Táticas surgidas em confrontos diretos entre mestres.' },
  { slug: 'superGM', category: 'lengthOrigin', namePt: 'Super GM', descriptionPt: 'Momentos táticos extraídos de jogos da elite mundial.' },
];

const THEME_BY_SLUG = new Map<string, ThemeCatalogEntry>(
  THEME_CATALOG.map((entry) => [entry.slug, entry]),
);

/**
 * Looks up the full catalog entry for a theme slug.
 */
export function getThemeEntry(slug: string): ThemeCatalogEntry | undefined {
  return THEME_BY_SLUG.get(slug);
}

/**
 * Returns the Brazilian Portuguese display label for a Lichess theme slug.
 */
export function getThemeLabelPt(slug: string): string {
  return THEME_BY_SLUG.get(slug)?.namePt ?? slug;
}

/**
 * Groups all 73 official themes into the 7 PT-BR categories.
 */
export function getThemesByCategory(): Record<ThemeCategoryId, ThemeCatalogEntry[]> {
  const grouped: Record<ThemeCategoryId, ThemeCatalogEntry[]> = {
    tactics: [],
    mates: [],
    phases: [],
    endgames: [],
    goals: [],
    special: [],
    lengthOrigin: [],
  };

  for (const entry of THEME_CATALOG) {
    grouped[entry.category].push(entry);
  }

  return grouped;
}
