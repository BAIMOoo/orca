import { spriteToPixelMatrix } from './pixel-avatar-codec'
import type { AnimePixelCategory, PixelSpriteEntry } from './pixel-avatar-types'

export const ANIME_PIXEL_CATEGORIES = {
  shonen: { name: '热血少年', nameEn: 'Shonen' },
  hero: { name: '人气主角', nameEn: 'Popular Leads' },
  heroine: { name: '经典女神', nameEn: 'Heroines' },
  mascot: { name: '萌宠经典', nameEn: 'Mascots' },
  classic: { name: '经典', nameEn: 'Classic' }
} as const satisfies Record<AnimePixelCategory, { name: string; nameEn: string }>

type SpriteDefinition = Omit<PixelSpriteEntry, 'gridSize' | 'palette' | 'grid'> & {
  palette: string
  grid: string
}

function defineSprites(definitions: readonly SpriteDefinition[]): readonly PixelSpriteEntry[] {
  return definitions.map(({ palette, grid, ...metadata }) => ({
    ...metadata,
    gridSize: 12,
    palette: Object.fromEntries(palette.split(' ').map((entry) => [entry[0], entry.slice(1)])),
    grid: grid.split('|')
  }))
}

export const ANIME_GALLERY_SPRITES = defineSprites([
  {
    id: 'luffy',
    name: '路飞',
    nameEn: 'Monkey D. Luffy',
    series: '海贼王',
    seriesEn: 'One Piece',
    category: 'shonen',
    palette: '.#e3f3f8 Y#f4bd48 R#e34d49 H#353342 S#ffdab5 E#393240',
    grid: '....YYYY....|...YYYYYY...|...RRRRRR...|.YYYYYYYYYY.|..HHSHSSHH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|...RRSSRR...|..RRRSSRRR..|............|............'
  },
  {
    id: 'naruto',
    name: '鸣人',
    nameEn: 'Naruto Uzumaki',
    series: '火影忍者',
    seriesEn: 'Naruto',
    category: 'shonen',
    palette: '.#e8f0fb Y#f7c438 H#384460 A#aebccc S#ffddbc E#2871ae X#df976a O#f88935',
    grid: '...Y.YY.Y...|..YYYYYYYY..|.YYYYYYYYYY.|..HHAAAAHH..|..YSSSSSSY..|..YSESSESY..|..XSESSESX..|...XSSSSX...|..HHHHHHHH..|..OOOHHOOO..|............|............'
  },
  {
    id: 'goku',
    name: '悟空',
    nameEn: 'Son Goku',
    series: '龙珠',
    seriesEn: 'Dragon Ball',
    category: 'shonen',
    palette: '.#fbefdf H#333443 S#ffdab5 E#413344 C#315197 O#f3792f',
    grid: '..HH...H....|...HHHHHH...|.HHHHHHHHH..|..HHHHHHHHH.|.HHSSHSSHH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..OCCSSCCO..|..OOOCCOOO..|............|............'
  },
  {
    id: 'tanjiro',
    name: '炭治郎',
    nameEn: 'Tanjiro Kamado',
    series: '鬼灭之刃',
    seriesEn: 'Demon Slayer',
    category: 'shonen',
    palette: '.#dbf0e9 H#653246 R#bb504c S#fde0c6 E#93374a C#343546 G#2eba87 W#fffcf1',
    grid: '....HH.H....|..HHHHHHHH..|.HHHHHHHHH..|..HHHSSRRH..|..HSSSSSRH..|..HSESSESH..|..RSESSESR..|..WSSSSSSW..|..WGGCCGGW..|..GCCGGCCG..|............|............'
  },
  {
    id: 'conan',
    name: '柯南',
    nameEn: 'Conan Edogawa',
    series: '名侦探柯南',
    seriesEn: 'Detective Conan',
    category: 'hero',
    palette: '.#e7f2fa H#483642 S#fde1c7 E#283759 A#617fa3 W#fffdf7 R#df434f C#385995',
    grid: '.....HHH....|..HHHH......|...HHHHHH...|..HHHHHHHH..|..HSSHSSSH..|..AAASSAAA..|..AWEAAEWA..|...SSSSSS...|..CRRWWRRC..|..CCCRRCCC..|............|............'
  },
  {
    id: 'frieren',
    name: '芙莉莲',
    nameEn: 'Frieren',
    series: '葬送的芙莉莲',
    seriesEn: 'Frieren: Beyond Journey’s End',
    category: 'hero',
    palette: '.#e2f2f5 H#babed8 T#ffbe97 S#fddfc8 E#367563 R#d05555 W#fffdf7 Y#d9ad53 C#474357',
    grid: '....HHHH....|...HHHHHH...|..HHHHHHHH..|..HHHSSSHH..|.TTSSSSSSTT.|..TSESSEST..|.HRSESSESRH.|.HHSSSSSSHH.|.H.WYCCYW.H.|..WWYYYYWW..|............|............'
  },
  {
    id: 'anya',
    name: '阿尼亚',
    nameEn: 'Anya Forger',
    series: '间谍过家家',
    seriesEn: 'Spy × Family',
    category: 'hero',
    palette: '.#f9eeef H#f294ad C#43394d S#fde3cd E#287761 Y#efbb52 R#ca465c',
    grid: '....HHHH....|..CHHHHHHC..|.CCYHHHHYCC.|..HHHHHHHH..|..HHSSHSHH..|..HSESSESH..|..HSESSESH..|..HSSSSSSH..|..HCYCCYCH..|..CCCRRCCC..|............|............'
  },
  {
    id: 'gojo',
    name: '五条悟',
    nameEn: 'Satoru Gojo',
    series: '咒术回战',
    seriesEn: 'Jujutsu Kaisen',
    category: 'hero',
    palette: '.#d3dcf5 H#ffffff S#fde2cd E#302e46 C#474464',
    grid: '...H.HH.H...|.HHHHHHHHH..|..HHHHHHHHH.|..HHHHHHHH..|..EEEEEEEE..|..EEEEEEEE..|..SSSSSSSS..|...SSSSSS...|...CCCCCC...|..CCCCCCCC..|............|............'
  },
  {
    id: 'miku',
    name: '初音未来',
    nameEn: 'Hatsune Miku',
    series: 'Vocaloid',
    seriesEn: 'Vocaloid',
    category: 'heroine',
    palette: '.#e3f4f4 H#36beb8 S#fde2cc E#176667 A#eb5280 C#3c435b',
    grid: '...HHHHHH...|..AHHHHHHA..|.H.HHHHHH.H.|.H.HSHSSH.H.|.H.HSSSSH.H.|.H.SESSES.H.|.H.SESSES.H.|.H..SSSS..H.|.H.CCHHCC.H.|..CCCHHCCC..|............|............'
  },
  {
    id: 'nezuko',
    name: '祢豆子',
    nameEn: 'Nezuko Kamado',
    series: '鬼灭之刃',
    seriesEn: 'Demon Slayer',
    category: 'heroine',
    palette: '.#f9eaef H#453443 S#fde1cb E#cc537a A#f693aa G#69b54f O#b56045',
    grid: '...HHHHHH...|..HHHHHHHH..|..HHHHHHAA..|..HHHSSSAH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|..HSGGGGSH..|..HHASSAHH..|..OOHAAHOO..|............|............'
  },
  {
    id: 'rem',
    name: '蕾姆',
    nameEn: 'Rem',
    series: 'Re:从零开始的异世界生活',
    seriesEn: 'Re:ZERO',
    category: 'heroine',
    palette: '.#dbe3f6 H#7aaced S#fde2ce E#3159a0 A#ff87ae W#fffcf8 C#3e3d54',
    grid: '...W.WW.W...|..HWWWWWWH..|..HHHHHHHH..|..HHHHHHAH..|.HHHHHSSSH..|.HHHHHSESH..|..HHHSSESH..|..HHSSSSSH..|...WCCCCW...|..CCCWWCCC..|............|............'
  },
  {
    id: 'asuka',
    name: '明日香',
    nameEn: 'Asuka Langley',
    series: 'EVA',
    seriesEn: 'Neon Genesis Evangelion',
    category: 'heroine',
    palette: '.#f9ece4 H#eb8240 S#fde1c9 E#2f6c9b R#da3942 C#433c4e',
    grid: '...HHHHHH...|..RRHHHHRR..|..RRHHHHRR..|..HHHSSHHH..|..HSSHSSSH..|..HSESSESH..|..HSESSESH..|..HSSSSSSH..|..HRRCCRRH..|.HRRRRRRRRH.|............|............'
  },
  {
    id: 'pikachu',
    name: '皮卡丘',
    nameEn: 'Pikachu',
    series: '宝可梦',
    seriesEn: 'Pokémon',
    category: 'mascot',
    palette: '.#fdf2de Y#ffcd3e E#43313a R#f05b41',
    grid: '.E........E.|.EE......EE.|..YY....YY..|..YYYYYYYY..|..YYYYYYYY..|..YEYYYYEY..|.YYYYYYYYYY.|.YRRYYYYRRY.|..YYYYYYYY..|...YYYYYY...|............|............'
  },
  {
    id: 'doraemon',
    name: '哆啦A梦',
    nameEn: 'Doraemon',
    series: '哆啦A梦',
    seriesEn: 'Doraemon',
    category: 'mascot',
    palette: '.#e1f2f9 B#2999d9 W#fffefa E#373648 R#e84b4e Y#ffbf35',
    grid: '....BBBB....|..BBBBBBBB..|..BBWWWWBB..|..BWEWWEWB..|.BWWWRRWWWB.|.BWWWWWWWWB.|..BWWWWWWB..|..BWWWWWWB..|..RRRYYRRR..|..BBWYYWBB..|............|............'
  },
  {
    id: 'totoro',
    name: '龙猫',
    nameEn: 'Totoro',
    series: '龙猫',
    seriesEn: 'My Neighbor Totoro',
    category: 'mascot',
    palette: '.#e6f1e7 H#80818a W#fffef6 E#383641 G#65ad64 B#f8e7bf',
    grid: '...H....H...|...H.GG.H...|..HHGGGGHH..|..HHHHHHHH..|.HWWWHHWWWH.|.HWEWHHWEWH.|.HHHHEEHHHH.|.HHHHHHHHHH.|.HHBBBBBBHH.|.HBBBBBBBBH.|............|............'
  },
  {
    id: 'chopper',
    name: '乔巴',
    nameEn: 'Tony Tony Chopper',
    series: '海贼王',
    seriesEn: 'One Piece',
    category: 'mascot',
    palette: '.#f7edf4 H#855044 P#f07b9e W#fffafe S#e4ab73 E#432e36 B#2868a7',
    grid: '....PPPP....|.H.PPPPPP.H.|.HHPWPPWPHH.|..PPPWWPPP..|..PPWPPWPP..|.PPPPPPPPPP.|..HSSSSSSH..|..HSESSESH..|...SSBBSS...|....SSSS....|............|............'
  },
  {
    id: 'rei',
    name: '绫波丽',
    nameEn: 'Rei Ayanami',
    series: 'EVA',
    seriesEn: 'Neon Genesis Evangelion',
    category: 'heroine',
    palette: '.#e9eefb H#83a1dd L#a3bbeb S#fde2d7 E#ab465e W#fffdf8 C#52658e G#76b9a6 R#dc745d',
    grid: '....LLLL....|...LLLLHH...|..LLLHHHHH..|..LHHSHSHH..|..HSHSSSHH..|..HSESSESH..|..HSSSSSSH..|...WSSSSW...|..WWCGGCWW..|..WWWRRWWW..|............|............'
  },
  {
    id: 'sailor-moon',
    name: '月野兔',
    nameEn: 'Usagi Tsukino',
    series: '美少女战士',
    seriesEn: 'Sailor Moon',
    category: 'heroine',
    palette: '.#f9edf4 H#f4c84f T#e3a53d S#ffdfc3 E#337bb2 R#df4b67 W#fffcf5 C#4a65a7',
    grid: '.HH......HH.|.HH.HHHH.HH.|..HHHHHHHH..|.H.HHHHHH.H.|.H.HHTTHH.H.|.H.SSRSSS.H.|.H.SESSES.H.|.H..SSSS..H.|.H.CCSSCC.H.|..WWRRRRWW..|............|............'
  },
  {
    id: 'kirby',
    name: '卡比',
    nameEn: 'Kirby',
    series: '星之卡比',
    seriesEn: 'Kirby',
    category: 'mascot',
    palette: '.#e5f1fa P#f895bc L#ffb2d0 E#414366 B#e9689b M#b95a82 R#df4e78',
    grid: '............|....PPPP....|...PLLLPP...|..PLLLPPPP..|.PPPPPPPPPP.|.PPPEPPEPPP.|.PPBPPPPBPP.|..PPPMMPPP..|..RPPPPPPR..|.RRRPPPPRRR.|..RR....RR..|............'
  },
  {
    id: 'zero-two',
    name: '零二',
    nameEn: 'Zero Two',
    series: 'DARLING in the FRANXX',
    seriesEn: 'DARLING in the FRANXX',
    category: 'hero',
    palette: '.#f7edf0 H#f28eac R#d44c60 W#fffaf3 S#ffdfcb E#25827e C#a84057 Y#edb76d',
    grid: '..R......R..|..RWHHHHWR..|..WHHHHHHW..|..HHHHHHHH..|..HHSSHSHH..|..HSESSESH..|..HSSSSSSH..|.HHHSSSSHHH.|.H.HRSSRH.H.|.HRRCYYCRRH.|............|............'
  }
])

// Keep the classic library independent of the bot fallback pool.
const CLASSIC_NAMES = {
  'cyber-twintails': ['赛博双马尾', 'Cyber Twintails'],
  'golden-knight': ['金发骑士', 'Golden Knight'],
  'red-scarf-hero': ['红围巾英雄', 'Red Scarf Hero'],
  'silver-sensei': ['银发老师', 'Silver Sensei'],
  'pink-neko': ['粉发猫耳', 'Pink Neko'],
  'aqua-bob': ['水蓝短发', 'Aqua Bob'],
  'goggles-hero': ['护目镜英雄', 'Goggles Hero'],
  'star-witch': ['星星魔女', 'Star Witch'],
  'violet-tactician': ['紫发军师', 'Violet Tactician'],
  'kitsune-miko': ['狐耳巫女', 'Kitsune Miko']
} as const

const CLASSIC_PALETTES: Record<string, string> = {
  'cyber-twintails': '.#e4f4f2 H#3ec2b2 S#fde2cc E#1d5d59 A#df5c76 C#384052',
  'golden-knight': '.#eef3fb H#edb93e S#fde2cc E#2a7558 A#3d66a8 C#3d66a8',
  'red-scarf-hero': '.#f6ecee H#303647 S#fde2cc E#b86a24 A#d44c59 C#2b3040',
  'silver-sensei': '.#edf0f6 H#ced5e3 S#fce4d2 E#a84052 A#3b4254 C#2f3545',
  'pink-neko': '.#f9edf3 H#eb8fae S#fde4d2 E#3a7eb5 A#f07196 C#4e455c',
  'aqua-bob': '.#e6f3fa H#63bce3 S#fde4d2 E#28629e A#f0829c C#354052',
  'goggles-hero': '.#faf0e6 H#e3813b S#fde2cc E#357d4f A#5b9bd5 C#3d5a80',
  'star-witch': '.#eceef8 H#4a4f8c S#fde4d2 E#d49d2a A#343866 C#343866',
  'violet-tactician': '.#f0ecf8 H#8d75c2 S#fde4d2 E#4a3875 A#2d3247 C#33364a',
  'kitsune-miko': '.#f9eeee H#63413d S#fde4d2 E#b8424d A#ffffff C#d44c59'
} satisfies Record<keyof typeof CLASSIC_NAMES, string>

// oxfmt-ignore
const CLASSIC_GRIDS: Record<string, string> = {
  'cyber-twintails': '...HHHHHH...|..HAHHHHAH..|.H.HHHHHH.H.|.H.HSSSSH.H.|.H.SSSSSS.H.|.H.SESSES.H.|.H.SESSES.H.|.H..SSSS..H.|.H.ACCCCA.H.|...CCCCCC...|............|............',
  'golden-knight': '.....H......|...HHHHHH...|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'red-scarf-hero': '...H..H.....|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AAAAAAAA..|..CCAAAACC..|............|............',
  'silver-sensei': '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'pink-neko': '..H......H..|..HH....HH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCAACCC..|..CCCCCCCC..|............|............',
  'aqua-bob': '...HHHHHH...|..HHAHHHHH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|..HSSSSSSH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'goggles-hero': '...HHHHHH...|..HAAHHAAH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'star-witch': '.....AA.....|....AAAA....|..AAAAAAAA..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'violet-tactician': '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HAASSAAH..|..HAEAAEAH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............',
  'kitsune-miko': '..A......A..|..AC....CA..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AACCCCAA..|..CCCCCCCC..|............|............'
} satisfies Record<keyof typeof CLASSIC_NAMES, string>

export const CLASSIC_PIXEL_SPRITES: readonly PixelSpriteEntry[] = defineSprites(
  Object.entries(CLASSIC_NAMES).map(([id, [name, nameEn]]) => ({
    id,
    name,
    nameEn,
    series: 'Orca',
    seriesEn: 'Orca',
    category: 'classic',
    palette: CLASSIC_PALETTES[id]!,
    grid: CLASSIC_GRIDS[id]!
  }))
)

export function resolveAnimeDefaultPixelSprite(botId: string): PixelSpriteEntry {
  const seed = botId || 'bot'
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619)
  }
  return ANIME_GALLERY_SPRITES[(hash >>> 0) % ANIME_GALLERY_SPRITES.length]!
}

export function pixelSpriteToDataUri(sprite: PixelSpriteEntry): string {
  const pixels = spriteToPixelMatrix(sprite, { transparentBg: true })
  const rects: string[] = []
  for (const [y, row] of pixels.entries()) {
    let x = 0
    while (x < row.length) {
      const fill = row[x]
      let end = x + 1
      while (end < row.length && row[end] === fill) {
        end += 1
      }
      if (fill !== null) {
        rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`)
      }
      x = end
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" shape-rendering="crispEdges"><rect width="12" height="12" fill="${sprite.palette['.']}"/>${rects.join('')}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
