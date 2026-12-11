export type AnimePixelSprite = {
  readonly id: string
  readonly palette: Readonly<Record<string, string>>
  /** 12 rows of 12 characters joined by '|'. */
  readonly grid: string
}

// 10 original 12x12 flat-block chibi anime pixel portraits (2px/cell at 24px, zero IP/copyright conflict).
export const ANIME_PIXEL_SPRITES: readonly AnimePixelSprite[] = [
  {
    id: 'cyber-twintails',
    palette: {
      '.': '#e4f4f2',
      H: '#3ec2b2',
      S: '#fde2cc',
      E: '#1d5d59',
      A: '#df5c76',
      C: '#384052'
    },
    grid: '...HHHHHH...|..HAHHHHAH..|.H.HHHHHH.H.|.H.HSSSSH.H.|.H.SSSSSS.H.|.H.SESSES.H.|.H.SESSES.H.|.H..SSSS..H.|.H.ACCCCA.H.|...CCCCCC...|............|............'
  },
  {
    id: 'golden-knight',
    palette: {
      '.': '#eef3fb',
      H: '#edb93e',
      S: '#fde2cc',
      E: '#2a7558',
      A: '#3d66a8',
      C: '#3d66a8'
    },
    grid: '.....H......|...HHHHHH...|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'red-scarf-hero',
    palette: {
      '.': '#f6ecee',
      H: '#303647',
      S: '#fde2cc',
      E: '#b86a24',
      A: '#d44c59',
      C: '#2b3040'
    },
    grid: '...H..H.....|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AAAAAAAA..|..CCAAAACC..|............|............'
  },
  {
    id: 'silver-sensei',
    palette: {
      '.': '#edf0f6',
      H: '#ced5e3',
      S: '#fce4d2',
      E: '#a84052',
      A: '#3b4254',
      C: '#2f3545'
    },
    grid: '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'pink-neko',
    palette: {
      '.': '#f9edf3',
      H: '#eb8fae',
      S: '#fde4d2',
      E: '#3a7eb5',
      A: '#f07196',
      C: '#4e455c'
    },
    grid: '..H......H..|..HH....HH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCAACCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'aqua-bob',
    palette: {
      '.': '#e6f3fa',
      H: '#63bce3',
      S: '#fde4d2',
      E: '#28629e',
      A: '#f0829c',
      C: '#354052'
    },
    grid: '...HHHHHH...|..HHAHHHHH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|..HSSSSSSH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'goggles-hero',
    palette: {
      '.': '#faf0e6',
      H: '#e3813b',
      S: '#fde2cc',
      E: '#357d4f',
      A: '#5b9bd5',
      C: '#3d5a80'
    },
    grid: '...HHHHHH...|..HAAHHAAH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'star-witch',
    palette: {
      '.': '#eceef8',
      H: '#4a4f8c',
      S: '#fde4d2',
      E: '#d49d2a',
      A: '#343866',
      C: '#343866'
    },
    grid: '.....AA.....|....AAAA....|..AAAAAAAA..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'violet-tactician',
    palette: {
      '.': '#f0ecf8',
      H: '#8d75c2',
      S: '#fde4d2',
      E: '#4a3875',
      A: '#2d3247',
      C: '#33364a'
    },
    grid: '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HAASSAAH..|..HAEAAEAH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'kitsune-miko',
    palette: {
      '.': '#f9eeee',
      H: '#63413d',
      S: '#fde4d2',
      E: '#b8424d',
      A: '#ffffff',
      C: '#d44c59'
    },
    grid: '..A......A..|..AC....CA..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AACCCCAA..|..CCCCCCCC..|............|............'
  }
]
