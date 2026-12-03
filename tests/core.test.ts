/**
 * 核心纯函数单元测试（vitest 风格）。
 *
 * 覆盖：
 *  - chapterParser: isSentenceEnd / splitSentences / splitParagraphs / isNoteParagraph / parseChapters
 *  - audioPackage: parseAudioManifest（音频包 manifest 校验与规整）
 *
 * 运行：npm test / npx vitest run tests/core.test.ts
 */
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { isSentenceEnd, splitSentences, splitParagraphs, isNoteParagraph, parseChapters } from '../src/utils/chapterParser'
import {
  parseAudioManifest,
  openAudioPackage,
  parseAudioPackage,
  formatBytes,
  AUDIO_PACKAGE_FORMAT,
  AUDIO_PACKAGE_VERSION,
  type ImportProgress,
} from '../src/utils/audioPackage'
import { activeSlotIndex, buildSegments, createAudioPlayer } from '../src/utils/audioPlayer'
import {
  parseMpegFrame,
  buildChapterGeometry,
  byteAtMs,
  byteRange,
  buildChunkSlots,
} from '../src/utils/chapterChunks'

describe('isSentenceEnd', () => {
  it('中文标点', () => {
    for (const ch of ['。', '！', '？', '；', '…', '\n']) expect(isSentenceEnd(ch)).toBe(true)
  })
  it('英文标点', () => {
    for (const ch of ['.', '!', '?', ';']) expect(isSentenceEnd(ch)).toBe(true)
  })
  it('非句末字符', () => {
    for (const ch of ['，', '、', '：', 'a', '1', '中', ' ']) expect(isSentenceEnd(ch)).toBe(false)
  })
})

describe('splitSentences', () => {
  it('空输入', () => expect(splitSentences('')).toEqual([]))
  it('中文简单句', () =>
    expect(splitSentences('你好。我是小明。')).toEqual(['你好。', '我是小明。']))
  it('末尾残句', () => expect(splitSentences('第一句。第二句未完')).toEqual(['第一句。', '第二句未完']))
  it('换行断句', () => expect(splitSentences('line1\nline2')).toEqual(['line1\n', 'line2']))
})

describe('isNoteParagraph', () => {
  it('注释标题行', () => expect(isNoteParagraph('注释', undefined)).toBe('note'))
  it('星号前缀', () => expect(isNoteParagraph('* 见原注……', undefined)).toBe('note'))
  it('方括号编号', () => expect(isNoteParagraph('〔1〕湖南是当时全国农民运动的中心。', undefined)).toBe('note'))
  it('数字编号', () => expect(isNoteParagraph('1、在华北……', undefined)).toBe('note'))
  it('普通正文', () => expect(isNoteParagraph('农民运动的兴起是一个极大的问题。', undefined)).toBe('text'))
})

describe('splitParagraphs', () => {
  it('按换行拆分并带类型', () => {
    const paras = splitParagraphs('正文一段。\n注释\n* 注一\n* 注二')
    const kinds = paras.map((p) => p.kind)
    expect(kinds[0]).toBe('text')
    expect(kinds[1]).toBe('note')
    expect(kinds[2]).toBe('note')
  })
})

describe('parseChapters', () => {
  it('章节数不足 3 视为无明显结构', () => {
    const chs = parseChapters('只有一段内容。\n没有明显章节。')
    expect(chs.length).toBe(1)
    expect(chs[0].title).toBe('正文')
  })
})

describe('parseAudioManifest', () => {
  it('非法 format 抛错', () => {
    expect(() => parseAudioManifest({ format: 'xxx', version: 1, book: { title: 't' }, chapters: [] })).toThrow()
  })
  it('版本不匹配抛错', () => {
    expect(() => parseAudioManifest({ format: AUDIO_PACKAGE_FORMAT, version: 99, book: { title: 't' }, chapters: [] })).toThrow()
  })
  it('缺书名抛错', () => {
    expect(() => parseAudioManifest({ format: AUDIO_PACKAGE_FORMAT, version: AUDIO_PACKAGE_VERSION, chapters: [] })).toThrow()
  })
  it('合法 manifest 规整句子与注释', () => {
    const m = parseAudioManifest({
      format: AUDIO_PACKAGE_FORMAT,
      version: AUDIO_PACKAGE_VERSION,
      book: { id: 'b-1', title: '测试书', sourceFile: 'book/source.epub', sourceFormat: 'epub' },
      package: { mode: 'full', chapterIds: ['ch-0'], sourceChapterCount: 1 },
      chapters: [
        {
          id: 'ch-0',
          title: '第一章',
          durationMs: 3000,
          sentenceCount: 1,
          sentences: [{ index: 0, text: '你好①。', kind: 'text', startMs: 0, endMs: 1500, voiceStartMs: 100, voiceEndMs: 1300, noteRef: ['n0'] }],
          notes: [{ id: 'n0', index: 0, text: '① 注释', kind: 'note', startMs: 1600, endMs: 3000, voiceStartMs: 1600, voiceEndMs: 2900 }],
          notesDurationMs: 3000,
        },
      ],
    })
    expect(m.book.title).toBe('测试书')
    expect(m.chapters).toHaveLength(1)
    expect(m.chapters[0].sentences[0].noteRef).toEqual(['n0'])
    expect(m.chapters[0].notes[0].id).toBe('n0')
  })

  it('透传章标题朗读区间，旧包缺省为 0', () => {
    const base = {
      format: AUDIO_PACKAGE_FORMAT,
      version: AUDIO_PACKAGE_VERSION,
      book: { id: 'b-1', title: '测试书', sourceFile: 'book/source.epub', sourceFormat: 'epub' as const },
      package: { mode: 'full' as const, chapterIds: ['ch-0'], sourceChapterCount: 1 },
    }
    const withTitle = parseAudioManifest({
      ...base,
      chapters: [{ id: 'ch-0', title: '湖南农民运动考察报告', titleStartMs: 0, titleEndMs: 1600, durationMs: 5000, sentences: [], notes: [] }],
    })
    expect(withTitle.chapters[0].titleStartMs).toBe(0)
    expect(withTitle.chapters[0].titleEndMs).toBe(1600)

    const legacy = parseAudioManifest({
      ...base,
      chapters: [{ id: 'ch-0', title: '湖南农民运动考察报告', durationMs: 5000, sentences: [], notes: [] }],
    })
    expect(legacy.chapters[0].titleStartMs).toBe(0)
    expect(legacy.chapters[0].titleEndMs).toBe(0)
  })
})

// ─────────────────────── 章标题朗读段（audioPlayer） ───────────────────────

describe('buildSegments 标题段', () => {
  const chapter = {
    id: 'ch-0',
    title: '湖南农民运动考察报告',
    titleStartMs: 0,
    titleEndMs: 1600,
    durationMs: 9000,
    sentenceCount: 2,
    // 正文整体排在标题之后（与 PC 端合成结果一致）
    sentences: [
      { index: 0, text: '甲。', kind: 'text' as const, startMs: 3150, endMs: 6000, voiceStartMs: 3200, voiceEndMs: 5900 },
      { index: 1, text: '乙。', kind: 'text' as const, startMs: 6000, endMs: 9000, voiceStartMs: 6050, voiceEndMs: 8800 },
    ],
    notes: [],
    notesDurationMs: 9000,
  }

  it('章首先插标题段，正文段整体后移', () => {
    const segs = buildSegments(chapter, true)
    expect(segs).toHaveLength(3)
    expect(segs[0]).toMatchObject({ kind: 'title', start: 0, end: 1600, index: -1 })
    expect(segs[1]).toMatchObject({ kind: 'body', start: 3150, sentenceIndex: 0 })
    expect(segs[2]).toMatchObject({ kind: 'body', start: 6000, sentenceIndex: 1 })
  })

  it('旧包（无标题区间）不插标题段', () => {
    const legacy = { ...chapter, titleStartMs: undefined, titleEndMs: undefined }
    const segs = buildSegments(legacy, true)
    expect(segs[0]).toMatchObject({ kind: 'body', start: 3150 })
  })

  it('从中间某句起播时跳过标题（不重复念）', () => {
    const segs = buildSegments(chapter, false)
    expect(segs[0]).toMatchObject({ kind: 'body', start: 3150 })
  })
})

// ───────────────── 整章顺序播放：时间轴推导高亮（进度途中零 seek） ─────────────────

describe('activeSlotIndex 位置推导', () => {
  const chapter = {
    id: 'ch-0',
    title: '章标题',
    titleStartMs: 0,
    titleEndMs: 1600,
    durationMs: 9000,
    sentenceCount: 2,
    sentences: [
      { index: 0, text: '甲。', kind: 'text' as const, startMs: 3150, endMs: 6000, voiceStartMs: 3200, voiceEndMs: 5900 },
      { index: 1, text: '乙。', kind: 'text' as const, startMs: 6000, endMs: 9000, voiceStartMs: 6050, voiceEndMs: 8800 },
    ],
    notes: [{ id: 'n0', index: 0, kind: 'note' as const, text: '注', startMs: 12000, endMs: 14000 }],
    notesDurationMs: 14000,
  }
  const segs = buildSegments(chapter, true)

  it('章标题区间 → 高亮标题', () => {
    expect(activeSlotIndex(segs, 0)).toBe(0)
    expect(activeSlotIndex(segs, 1599)).toBe(0)
  })
  it('标题与正文的静音空档不吃掉高亮（停在上一句标题）', () => {
    expect(activeSlotIndex(segs, 2000)).toBe(0)
    expect(activeSlotIndex(segs, 3000)).toBe(0)
  })
  it('正文按区间落到对应句', () => {
    expect(activeSlotIndex(segs, 3150)).toBe(1)
    expect(activeSlotIndex(segs, 5999)).toBe(1)
    expect(activeSlotIndex(segs, 6000)).toBe(2)
    expect(activeSlotIndex(segs, 8999)).toBe(2)
  })
  it('注释排在正文之后，播到注释区才高亮注释', () => {
    expect(segs[3]).toMatchObject({ kind: 'note', start: 12000 })
    expect(activeSlotIndex(segs, 11000)).toBe(2) // 仍在正文第 2 句
    expect(activeSlotIndex(segs, 12000)).toBe(3)
    expect(activeSlotIndex(segs, 13999)).toBe(3)
  })
  it('越过章尾仍停在最后一个槽位（高亮不闪断，收尾交给 tick 的 end+500 判定）', () => {
    expect(activeSlotIndex(segs, 999999)).toBe(3)
    expect(activeSlotIndex(segs, -1)).toBe(-1)
  })

  it('时间轴严格按时间升序（保证顺序播放不跳转）', () => {
    const starts = segs.map((s) => s.start)
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
    expect(starts).toEqual([0, 3150, 6000, 12000])
  })
})

// ─────────────────────── 音频包流式解析（openAudioPackage） ───────────────────────

const PACKAGE_MANIFEST = {
  format: AUDIO_PACKAGE_FORMAT,
  version: AUDIO_PACKAGE_VERSION,
  book: { id: 'b-test', title: '测试书', sourceFile: 'book/source.txt', sourceFormat: 'txt' as const },
  package: { mode: 'full' as const, chapterIds: ['ch-0', 'ch-1'], sourceChapterCount: 2 },
  chapters: [
    {
      id: 'ch-0',
      title: '第一章',
      durationMs: 1000,
      sentenceCount: 1,
      sentences: [{ index: 0, text: '甲。', kind: 'text' as const, startMs: 0, endMs: 1000 }],
      notes: [],
      notesDurationMs: 1000,
    },
    {
      id: 'ch-1',
      title: '第二章',
      durationMs: 1000,
      sentenceCount: 1,
      sentences: [{ index: 0, text: '乙。', kind: 'text' as const, startMs: 0, endMs: 1000 }],
      notes: [],
      notesDurationMs: 1000,
    },
  ],
}

async function makePackageZip(compression: 'DEFLATE' | 'STORE' = 'DEFLATE'): Promise<ArrayBuffer> {
  const zip = new JSZip()
  zip.file('manifest.json', JSON.stringify(PACKAGE_MANIFEST))
  zip.file('book/source.txt', '原始文本')
  zip.file('audio/ch-0.mp3', new Uint8Array([1, 2, 3, 4]))
  zip.file('audio/ch-1.mp3', new Uint8Array([5, 6]))
  return await zip.generateAsync({ type: 'arraybuffer', compression })
}

describe('openAudioPackage', () => {
  it('只解析目录与 manifest，章节按需读取', async () => {
    const opened = await openAudioPackage(await makePackageZip())
    expect(opened.manifest.book.title).toBe('测试书')
    expect([...opened.audioChapterIds].sort()).toEqual(['ch-0', 'ch-1'])
    expect(opened.source).toEqual({ name: 'book/source.txt', ext: 'txt' })
    expect([...(await opened.readChapter('ch-0'))!]).toEqual([1, 2, 3, 4])
    expect([...(await opened.readChapter('ch-1'))!]).toEqual([5, 6])
    expect(await opened.readChapter('ch-missing')).toBeNull()
    const src = await opened.readSource()
    expect(new TextDecoder().decode(src!)).toBe('原始文本')
  })

  it('缺 manifest.json 时抛出可读错误', async () => {
    const zip = new JSZip()
    zip.file('audio/ch-0.mp3', new Uint8Array([1]))
    const buf = await zip.generateAsync({ type: 'arraybuffer' })
    await expect(openAudioPackage(buf)).rejects.toThrow(/manifest\.json/)
  })

  it('parseAudioPackage 兼容包装仍能全量取回', async () => {
    const pkg = await parseAudioPackage(await makePackageZip())
    expect(pkg.audio.size).toBe(2)
    expect(pkg.source?.ext).toBe('txt')
    expect(pkg.manifest.chapters).toHaveLength(2)
  })

  it('逐章上报导入进度', async () => {
    const events: ImportProgress[] = []
    await parseAudioPackage(await makePackageZip(), (p) => events.push(p))
    expect(events.some((e) => e.phase === 'manifest')).toBe(true)
    const unzip = events.filter((e) => e.phase === 'unzip')
    expect(unzip.map((e) => e.current)).toEqual([1, 2])
    expect(unzip.every((e) => e.total === 2)).toBe(true)
  })

  it('STORE（不压缩）条目也能正确读取', async () => {
    const opened = await openAudioPackage(await makePackageZip('STORE'))
    expect([...(await opened.readChapter('ch-0'))!]).toEqual([1, 2, 3, 4])
    expect(new TextDecoder().decode((await opened.readSource())!)).toBe('原始文本')
    await opened.close()
  })
})

// ───────────────── 切句模式：mp3 帧结构解析 + 按句切字节 ─────────────────

/** 拼一段假的 MPEG1 Layer III mp3：128kbps / 44100Hz → 1044 字节/帧，26.12ms/帧 */
function fakeMp3(firstFrameBytes = 0xff, secondFrameBytes = 0xfb, bitrateIndex = 9, srIndex = 0) {
  const frameLen = 417
  // 800 帧 ≈ 21s，够放下测试用例里的时间轴（最长 14000ms）
  const frames = 800
  const bytes = new Uint8Array(10 + frames * frameLen)
  bytes.set([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0], 0) // ID3v2 tag（长度 0，占满 10 字节）
  for (let i = 0; i < frames; i++) {
    const off = 10 + i * frameLen
    bytes[off] = firstFrameBytes
    bytes[off + 1] = secondFrameBytes
    bytes[off + 2] = (bitrateIndex << 4) | (srIndex << 2) // 128kbps / 44100Hz
    bytes[off + 3] = 0
    for (let j = 4; j < frameLen; j++) bytes[off + j] = 0x41
  }
  return bytes
}

describe('parseMpegFrame / buildChapterGeometry', () => {
  it('跳过 ID3v2 并解出 MPEG1 Layer III 的帧结构', () => {
    const f = parseMpegFrame(fakeMp3())!
    expect(f.offset).toBe(10)
    // 128kbps @44100Hz：1152/44100 × 16000 字节/秒 ≈ 417 字节/帧
    expect(f.frameLen).toBe(417)
    expect(f.samplesPerFrame).toBe(1152)
    expect(f.sampleRate).toBe(44100)
  })

  it('换成 32kbps/16kHz（MPEG2 Layer III）换算为 144 字节/帧', () => {
    const b = new Uint8Array(600)
    // MPEG2 (version=2) Layer III, bitrate 32kbps(idx=4), sr 16000(idx=2)
    b.set([0xff, 0xf3, (4 << 4) | (2 << 2), 0], 0)
    const f = parseMpegFrame(b)!
    expect(f.samplesPerFrame).toBe(576)
    expect(f.frameLen).toBe(144)
    expect(f.sampleRate).toBe(16000)
  })

  it('非 mp3 / 层号不符 返回 null', () => {
    const bad = new Uint8Array([1, 2, 3, 4, 5])
    expect(parseMpegFrame(bad)).toBeNull()
  })

  it('按帧数推算整章时长，并让时间↔字节线性对应', () => {
    const geo = buildChapterGeometry(fakeMp3())!
    expect(geo.frameCount).toBe(800)
    expect(geo.durationMs).toBeCloseTo((800 * 1152) / 44100 * 1000, 5)
    // 绝对帧映射：ms ÷ 每帧时长(1152/44100) = 帧序号
    const per = (1152 / 44100) * 1000
    const at = (ms: number) => 10 + Math.round(ms / per) * 417
    expect(byteAtMs(geo, 0)).toBe(10)
    expect(byteAtMs(geo, geo.durationMs)).toBe(10 + 799 * 417)
    expect(byteAtMs(geo, 10000)).toBe(at(10000))
  })
})

/**
 * 真包（毛选 ch-3）的坑：第一帧是 180 字节 / 40kbps，其余十万余帧全是 144 字节 / 32kbps。
 * 帧起点必须把首帧单独算进去，否则 fi>=1 的起点会落在第一帧内部 → 解码丢帧、
 * 句间静音被吃掉一帧（36ms），听感「赶」。
 */
describe('首帧长度 ≠ 全章帧长（真包实况）', () => {
  /** 首帧 40kbps@16k(180B)，其后 800 帧 32kbps@16k(144B) */
  function fakeMp3WithBigFirstFrame(frames = 800) {
    const bytes = new Uint8Array(10 + 180 + frames * 144)
    bytes.set([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0], 0) // ID3v2（长度 0）
    for (const off of [10, 190]) {
      bytes[off] = 0xff
      bytes[off + 1] = 0xf3 // MPEG2、Layer III、无 CRC
    }
    bytes[12] = (5 << 4) | (2 << 2) // 首帧 40kbps / 16000Hz
    for (let i = 0; i < frames; i++) {
      const off = 190 + i * 144
      bytes[off] = 0xff
      bytes[off + 1] = 0xf3
      bytes[off + 2] = (4 << 4) | (2 << 2) // 其余帧 32kbps / 16000Hz
      bytes[off + 3] = 0
      for (let j = 4; j < 144; j++) bytes[off + j] = 0x41
    }
    return bytes
  }

  it('链校验挑出 144 作为统一帧长，并记下首帧 180', () => {
    const geo = buildChapterGeometry(fakeMp3WithBigFirstFrame())!
    expect(geo.frames.frameLen).toBe(144)
    expect(geo.firstFrameLen).toBe(180)
    expect(geo.frameCount).toBe(801) // 800 + 第一帧
  })

  it('帧起点把首帧长度算进去，每帧起点都落在真正的帧头', () => {
    const geo = buildChapterGeometry(fakeMp3WithBigFirstFrame())!
    // 第 0 帧 → ID3 之后；第 1 帧 → 首帧末尾；第 2 帧 → 再一帧
    expect(byteAtMs(geo, 0)).toBe(10)
    expect(byteAtMs(geo, geo.durationMs / 801)).toBe(190)
    expect(byteAtMs(geo, (geo.durationMs / 801) * 2)).toBe(334)
    expect(byteAtMs(geo, geo.durationMs)).toBe(190 + 799 * 144)
  })

  it('首帧也参与「时间→帧」的标定：中点落在正中间那帧', () => {
    const geo = buildChapterGeometry(fakeMp3WithBigFirstFrame())!
    // 绝对帧映射：durationMs/2 = 14418ms ÷ 36ms/帧 = 400.5 → 第 401 帧；
    // 起点要把首帧那 180 字节单独算进去
    const mid = byteAtMs(geo, geo.durationMs / 2)
    expect(mid).toBe(10 + 180 + 400 * 144)
  })
})

describe('前导补偿：Xing 元数据帧 + 编码器延迟', () => {
  /** 首帧 40kbps@16k(180B, 可当 Xing 表头帧) + 其后 400 帧 32kbps@16k(144B) */
  function fakeWithXing(withTag: boolean) {
    const frames = 400
    const bytes = new Uint8Array(10 + 180 + frames * 144)
    bytes.set([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0], 0)
    bytes[10] = 0xff
    bytes[11] = 0xf3
    bytes[12] = (5 << 4) | (2 << 2) // 首帧 40kbps / 16000Hz
    if (withTag) bytes.set([0x49, 0x6e, 0x66, 0x6f], 10 + 21) // "Info"，帧头4+side info 17 之后
    for (let i = 0; i < frames; i++) {
      const off = 190 + i * 144
      bytes[off] = 0xff
      bytes[off + 1] = 0xf3
      bytes[off + 2] = (4 << 4) | (2 << 2)
      for (let j = 4; j < 144; j++) bytes[off + j] = 0x41
    }
    return bytes
  }

  it('首帧是 Xing/Info 元数据帧 → 补 3 帧（36 + 72ms）', () => {
    const geo = buildChapterGeometry(fakeWithXing(true))!
    expect(geo.leadMs).toBeCloseTo(3 * 36, 5)
    // 0ms 不再落在首帧（那是个表头帧），而是跳过表头 + 2 帧编码器延迟
    expect(byteAtMs(geo, 0)).toBe(10 + 180 + 2 * 144)
  })

  it('首帧是普通音频帧（已剥前导的新包）→ 不补偿', () => {
    const geo = buildChapterGeometry(fakeWithXing(false))!
    expect(geo.leadMs).toBe(0)
    expect(byteAtMs(geo, 0)).toBe(10)
  })
})

describe('buildChunkSlots 按句切段（本段开头 → 下一段开头）', () => {
  const chapter: any = {
    id: 'ch-0',
    title: '章',
    titleStartMs: 0,
    titleEndMs: 1600,
    durationMs: 9000,
    sentenceCount: 2,
    sentences: [
      { index: 0, text: '甲。', kind: 'text', startMs: 3150, endMs: 6000 },
      { index: 1, text: '乙。', kind: 'text', startMs: 6000, endMs: 9000 },
    ],
    notes: [{ id: 'n0', index: 0, kind: 'note', text: '注', startMs: 12000, endMs: 14000 }],
    notesDurationMs: 14000,
  }

  it('每句的区间到「下一句开头」为止，不留重叠', () => {
    const slots = buildChunkSlots(chapter, true)
    expect(slots.map((s) => s.kind)).toEqual(['title', 'body', 'body', 'note'])
    expect(slots[1]).toMatchObject({ kind: 'body', sentenceIndex: 0, startMs: 3150, endMs: 6000 })
    expect(slots[2]).toMatchObject({ kind: 'body', sentenceIndex: 1, startMs: 6000, endMs: 12000 })
    expect(slots[3]).toMatchObject({ kind: 'note', noteId: 'n0', startMs: 12000, endMs: 14000 })
  })

  it('每段都落在帧边界上，且相邻段在字节层面正好首尾相接', () => {
    const geo = buildChapterGeometry(fakeMp3())!
    const slots = buildChunkSlots(chapter, true)
    for (const s of slots) {
      const r = byteRange(geo, s.cutStartMs, s.cutEndMs)
      expect((r.start - geo.frames.offset) % geo.frames.frameLen).toBe(0)
      expect((r.end - geo.frames.offset) % geo.frames.frameLen).toBe(0)
    }
    for (let i = 1; i < slots.length; i++) {
      // 逻辑区间：本段结尾 = 下一段开头（中间那点静音归本段，播完即切）
      expect(slots[i].startMs).toBeGreaterThanOrEqual(slots[i - 1].endMs)
      // 物理区间：下一段绝不越过上一段的结尾，也就是「绝不把下一句开头读进来」
      const prev = byteRange(geo, slots[i - 1].cutStartMs, slots[i - 1].cutEndMs)
      const cur = byteRange(geo, slots[i].cutStartMs, slots[i].cutEndMs)
      expect(cur.start).toBeGreaterThanOrEqual(prev.end)
    }
  })

  it('无注释时末句用整章时长封口', () => {
    const noNote = { ...chapter, notes: [] }
    const slots = buildChunkSlots(noNote, true)
    expect(slots[2]).toMatchObject({ kind: 'body', sentenceIndex: 1, endMs: 14000 })
  })

  it('旧包（无标题区间）不产生标题段', () => {
    const legacy = { ...chapter, titleStartMs: undefined, titleEndMs: undefined }
    const slots = buildChunkSlots(legacy, true)
    expect(slots[0].kind).toBe('body')
  })

  it('零长度句（纯标点 / 注释标记）不单独成段', () => {
    // 真包实况：… 、”、〔2〕、）、* * * 这类片段 TTS 不发声，startMs == endMs。
    // 给它切段只能切出 1 帧 → 播出来是「下一句开头的一小截」+ 一次切段停顿。
    const withPunct = {
      ...chapter,
      sentences: [
        { index: 0, text: '甲。', kind: 'text', startMs: 3150, endMs: 6000 },
        { index: 1, text: '…', kind: 'text', startMs: 6000, endMs: 6000 },
        { index: 2, text: '乙。', kind: 'text', startMs: 6000, endMs: 9000 },
      ],
    }
    const slots = buildChunkSlots(withPunct, true)
    expect(slots.map((s) => s.kind)).toEqual(['title', 'body', 'body', 'note'])
    // 甲句的段照旧到 6000 收口，零长度句不再插进来
    expect(slots[1]).toMatchObject({ sentenceIndex: 0, startMs: 3150, endMs: 6000 })
    expect(slots[2]).toMatchObject({ sentenceIndex: 2, startMs: 6000, endMs: 12000 })
  })
})

describe('注释插播（正文念到〔1〕先念男声注释，再回正文）', () => {
  // 音频包里注释是整块排在正文之后的，靠 sentence.noteRef 关联。
  // 播放顺序应当把注释搬到引用它的那句后面，而不是念完正文再统一念注释。
  const chapter: any = {
    id: 'ch-0',
    title: '章',
    titleStartMs: 0,
    titleEndMs: 1600,
    durationMs: 12000,
    sentenceCount: 3,
    sentences: [
      { index: 0, text: '甲。', kind: 'text', startMs: 3150, endMs: 5000, noteRef: ['n0'] },
      { index: 1, text: '乙。', kind: 'text', startMs: 5000, endMs: 8000 },
      { index: 2, text: '丙〔1〕。', kind: 'text', startMs: 8000, endMs: 12000, noteRef: ['n1', 'n2'] },
    ],
    notes: [
      { id: 'n0', index: 0, kind: 'note', text: '注0', startMs: 12200, endMs: 14000 },
      { id: 'n1', index: 1, kind: 'note', text: '注1', startMs: 14100, endMs: 16000 },
      { id: 'n2', index: 2, kind: 'note', text: '注2', startMs: 16100, endMs: 18000 },
    ],
    notesDurationMs: 18000,
  }

  it('注释紧跟引用它的正文句，且章末不再重复', () => {
    const slots = buildChunkSlots(chapter, true)
    expect(slots.map((s) => (s.kind === 'note' ? `note:${s.noteId}` : s.kind === 'body' ? `body:${s.sentenceIndex}` : s.kind)))
      .toEqual(['title', 'body:0', 'note:n0', 'body:1', 'body:2', 'note:n1', 'note:n2'])
  })

  it('插播的注释带 inlined 标记（界面据此不滚动到章末注释块）', () => {
    const slots = buildChunkSlots(chapter, true)
    const notes = slots.filter((s) => s.kind === 'note')
    expect(notes.every((n) => n.kind === 'note' && n.inlined === true)).toBe(true)
  })

  it('同一注释被多句引用只插播一次', () => {
    const dup = {
      ...chapter,
      sentences: [
        { index: 0, text: '甲〔1〕。', kind: 'text', startMs: 3150, endMs: 5000, noteRef: ['n0'] },
        { index: 1, text: '乙〔1〕。', kind: 'text', startMs: 5000, endMs: 8000, noteRef: ['n0'] },
      ],
      notes: [{ id: 'n0', index: 0, kind: 'note', text: '注0', startMs: 8200, endMs: 10000 }],
      notesDurationMs: 10000,
      durationMs: 8000,
    }
    const slots = buildChunkSlots(dup as any, false)
    const count = slots.filter((s) => s.kind === 'note' && s.noteId === 'n0').length
    expect(count).toBe(1)
    // 插在第一句后面
    expect(slots.map((s) => s.kind)).toEqual(['body', 'note', 'body'])
  })

  it('没被任何正文句引用的注释仍在章末照常念', () => {
    const orphan = {
      ...chapter,
      sentences: [
        { index: 0, text: '甲。', kind: 'text', startMs: 3150, endMs: 5000, noteRef: ['n0'] },
        { index: 1, text: '乙。', kind: 'text', startMs: 5000, endMs: 8000 },
      ],
      notes: [
        { id: 'n0', index: 0, kind: 'note', text: '注0', startMs: 8200, endMs: 10000 },
        { id: 'n9', index: 1, kind: 'note', text: '孤儿注', startMs: 10100, endMs: 12000 },
      ],
      notesDurationMs: 12000,
      durationMs: 8000,
    }
    const slots = buildChunkSlots(orphan as any, false)
    expect(slots.map((s) => (s.kind === 'note' ? `note:${s.noteId}` : `body:${s.sentenceIndex}`)))
      .toEqual(['body:0', 'note:n0', 'body:1', 'note:n9'])
    const n9 = slots.find((s) => s.kind === 'note' && s.noteId === 'n9') as any
    expect(n9.inlined).toBeUndefined()
  })

  it('搬动只改播放顺序，切字节区间保持原样', () => {
    const plain = {
      ...chapter,
      sentences: chapter.sentences.map((s: any) => ({ ...s, noteRef: undefined })),
    }
    const withRefs = buildChunkSlots(chapter, true)
    const withoutRefs = buildChunkSlots(plain as any, true)
    const byNote = new Map(withoutRefs.filter((s) => s.kind === 'note').map((s) => [s.kind === 'note' ? s.noteId : '', s]))
    for (const s of withRefs) {
      if (s.kind !== 'note') continue
      const old = byNote.get(s.noteId) as any
      expect(s.cutStartMs).toBe(old.cutStartMs)
      expect(s.cutEndMs).toBe(old.cutEndMs)
      expect(s.startMs).toBe(old.startMs)
      expect(s.endMs).toBe(old.endMs)
    }
  })
})

describe('段首借位预热（消除每句开头那声「呲」）', () => {
  // mp3 的比特蓄水池：每帧要回前面几十字节取主数据（实测 main_data_begin 回溯
  // 26~96 字节）。切片单独解码时前面没有那些字节，头 1~2 帧解不出来 —— 听感是
  // 每句开头一声极短的「呲」。修法：段首往回借到「上一句说完」，借的是文件里
  // 本来就有的真静音。
  const chapter: any = {
    id: 'ch-0',
    title: '章',
    titleStartMs: 0,
    titleEndMs: 1600,
    durationMs: 9000,
    sentenceCount: 3,
    sentences: [
      { index: 0, text: '甲。', kind: 'text', startMs: 3150, endMs: 6000, voiceStartMs: 3200, voiceEndMs: 5400 },
      { index: 1, text: '乙。', kind: 'text', startMs: 6000, endMs: 9000, voiceStartMs: 6500, voiceEndMs: 8400 },
      { index: 2, text: '丙。', kind: 'text', startMs: 9000, endMs: 12000, voiceStartMs: 9600, voiceEndMs: 11500 },
    ],
    notes: [],
    notesDurationMs: 12000,
  }

  it('段首往前借到上一句念完的位置（拿整段句间静音当解码器预热）', () => {
    const slots = buildChunkSlots(chapter, true)
    const body = slots.filter((s) => s.kind === 'body')
    // 上一句念到 5400（+40ms 韵尾余量）→ 第 2 句的段首从 5440 起，
    // 而它 6000 才开口，所以段首自带 560ms 真静音当预热
    expect(body[1].cutStartMs).toBe(5440)
    expect(body[1].startMs).toBe(6000) // 逻辑起点（高亮用）不动
    expect(6000 - body[1].cutStartMs).toBeGreaterThanOrEqual(72) // 够补蓄水池
    expect(body[2].cutStartMs).toBe(8440)
  })

  it('第一段没有「上一句」，段首就是逻辑起点（不做无意义的回退）', () => {
    const slots = buildChunkSlots(chapter, true)
    expect(slots[0]).toMatchObject({ kind: 'title', cutStartMs: 0, startMs: 0 })
    // 无标题的旧包：第一句也没得借
    const legacy = { ...chapter, titleStartMs: undefined, titleEndMs: undefined }
    const l = buildChunkSlots(legacy, false)
    expect(l[0]).toMatchObject({ kind: 'body', cutStartMs: 3150, startMs: 3150 })
  })

  it('借位不越界：绝不超上限，也绝不侵入上一段已播的字节', () => {
    const long: any = {
      ...chapter,
      sentences: [
        { index: 0, text: '甲。', kind: 'text', startMs: 0, endMs: 2000, voiceStartMs: 0, voiceEndMs: 1000 },
        // 上一句念到 1000，这句 30000 才开口 → 中间 29000ms 空白，只借上限内的量
        { index: 1, text: '乙。', kind: 'text', startMs: 30000, endMs: 32000, voiceStartMs: 30500, voiceEndMs: 31500 },
      ],
      notesDurationMs: 32000,
    }
    const slots = buildChunkSlots(long, false)
    expect(slots[1].cutStartMs).toBe(30000 - 1200)
  })

  it('物理区间严格首尾相接：整章每个字节只播一次，不重叠也不留空', () => {
    const geo = buildChapterGeometry(fakeMp3())!
    const slots = buildChunkSlots(chapter, true)
    for (let i = 1; i < slots.length; i++) {
      const prev = byteRange(geo, slots[i - 1].cutStartMs, slots[i - 1].cutEndMs)
      const cur = byteRange(geo, slots[i].cutStartMs, slots[i].cutEndMs)
      // 不重叠：下一段起点 ≥ 上一段终点（不会有两个字被念两遍）
      expect(cur.start).toBeGreaterThanOrEqual(prev.end)
      // 不留空：上一段终点 ≥ 本段起点（否则中间有音频永远播不到）
      expect(prev.end).toBeGreaterThanOrEqual(cur.start)
    }
  })

  it('段尾留一点韵尾余量（voiceEnd 是最后一个字的时间戳，声波尾巴还会再响一会儿）', () => {
    const slots = buildChunkSlots(chapter, true)
    const body = slots.filter((s) => s.kind === 'body')
    // 逻辑 endMs 已经是「下一句开头」，物理 cutEnd 落在 voiceEnd 之后一点
    expect(body[0].cutEndMs).toBeGreaterThan(5400)
    expect(body[0].cutEndMs).toBeLessThan(body[1].cutStartMs === 5400 ? Infinity : Infinity)
    expect(body[0].cutEndMs).toBe(5440)
  })

  it('voiceEndMs 缺失的旧包退回 endMs，不会算出零长度或倒挂的段', () => {
    const old: any = {
      ...chapter,
      sentences: [
        { index: 0, text: '甲。', kind: 'text', startMs: 1000, endMs: 3000 },
        { index: 1, text: '乙。', kind: 'text', startMs: 3000, endMs: 5000 },
      ],
      notesDurationMs: 5000,
    }
    const slots = buildChunkSlots(old, false)
    for (const s of slots) expect(s.cutEndMs).toBeGreaterThan(s.cutStartMs)
    expect(slots[1].cutStartMs).toBe(3000)
  })
})

describe('formatBytes', () => {
  it('按量级给出可读单位', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1024 * 1024 * 3)).toBe('3.0 MB')
    expect(formatBytes(Math.round(1024 ** 3 * 1.2))).toBe('1.20 GB')
  })
})

/**
 * 倍速回归测试。
 *
 * 背景：切句模式每句换一个 blob src，而改src 会触发媒体加载流程，实测会把
 * playbackRate 复位到 defaultPlaybackRate（默认 1.0）。原来 playSlot 里
 * `a.playbackRate = rate` 写在 `a.src = url` **之前**，于是每句都被冲成 1.0x，
 * 设置面板的倍速完全失效（v1.6.3 引入的回归）。
 *
 * 修法：把倍速移到 src 之后，并设 defaultPlaybackRate 作复位兜底。
 * 本例断言 defaultPlaybackRate 被设成用户选的倍速 —— 这是复位后的回落值，
 * 也就是这段修复的核心兜底。
 */
describe('播放倍速（v1.6.7回归修复）', () => {
  /** 装一个最小 HTMLAudioElement 替身，记录被写进去的属性 */
  function stubAudio(): { created: () => any } {
    let instance: any = null
    class FakeAudio {
      src = ''
      paused = true
      currentTime = 0
      playbackRate = 1
      defaultPlaybackRate = 1
      preload = ''
      error: unknown = null
      addEventListener() {}
      removeEventListener() {}
      play() { return Promise.resolve() }
      pause() {}
    }
    const g: any = globalThis
    g.Audio = function () {
      instance = new FakeAudio()
      return instance
    } as unknown as typeof Audio
    return { created: () => instance }
  }

  const emptyChapter: any = {
    chapterId: 'ch-0',
    title: '空章',
    sentences: [],
    notes: [],
    durationMs: 0,
    notesDurationMs: 0,
  }

  it('playChapter 用传入的 rate 设置 defaultPlaybackRate（换src 复位后的回落值）', async () => {
    const g: any = globalThis
    const prevAudio = g.Audio
    const prevWindow = g.window
    const { created } = stubAudio()
    g.window = { setTimeout, clearTimeout, setInterval, clearInterval }
    try {
      const p = createAudioPlayer()
      // url 传空串=> 不发网络请求，直接走回退分支并在 segments 为空时提前返回
      await p.playChapter({ url: '', chapter: emptyChapter, rate: 0.6, callbacks: {} })
      expect(created().defaultPlaybackRate).toBe(0.6)
    } finally {
      g.Audio = prevAudio
      g.window = prevWindow
    }
  })

  it('rate 非法（0/负数/NaN）时回落到 1.0，不把 0 或 NaN 塞进播放器', async () => {
    const g: any = globalThis
    const prevAudio = g.Audio
    const prevWindow = g.window
    const { created } = stubAudio()
    g.window = { setTimeout, clearTimeout, setInterval, clearInterval }
    try {
      for (const bad of [0, -1, Number.NaN]) {
        const p = createAudioPlayer()
        await p.playChapter({ url: '', chapter: emptyChapter, rate: bad, callbacks: {} })
        expect(created().defaultPlaybackRate).toBe(1)
        expect(Number.isNaN(created().defaultPlaybackRate)).toBe(false)
      }
    } finally {
      g.Audio = prevAudio
      g.window = prevWindow
    }
  })
})
