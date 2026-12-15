// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EN_PIXEL_AVATAR_STUDIO_LABELS } from './pixel-avatar-studio-labels'
import { MAX_IMPORT_IMAGE_BYTES } from './pixel-import-quantize'
import { PixelAvatarImageImportPanel, type DecodedImportImage } from './PixelAvatarImageImportPanel'

afterEach(() => {
  cleanup()
})

function makeDecodedSample(
  fileName = 'hero.png',
  rgb: readonly [number, number, number] = [220, 80, 100]
): DecodedImportImage {
  const width = 4
  const height = 4
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = rgb[0]
    rgba[i * 4 + 1] = rgb[1]
    rgba[i * 4 + 2] = rgb[2]
    rgba[i * 4 + 3] = 255
  }
  return { rgba, width, height, fileName }
}

function makePngHeaderBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(24))
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0)
  bytes.set([0, 0, 0, 13], 8)
  bytes.set([73, 72, 68, 82], 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

it('rejects SVG files and oversized files before decoding', () => {
  const decodeSpy = vi.fn(async () => makeDecodedSample())
  render(
    <PixelAvatarImageImportPanel
      gridSize={12}
      labels={EN_PIXEL_AVATAR_STUDIO_LABELS}
      decodeImageFile={decodeSpy}
      onConfirmPixels={() => {}}
      onCancel={() => {}}
    />
  )

  const input = screen.getByTestId('pixel-image-import-input')
  const svgFile = new File(['<svg></svg>'], 'evil.svg', { type: 'image/svg+xml' })
  fireEvent.change(input, { target: { files: [svgFile] } })
  const alertEl = screen.getByRole('alert')
  expect(alertEl.textContent).toBe(EN_PIXEL_AVATAR_STUDIO_LABELS.importErrSvgRejected)
  // B3: error banner text uses high-contrast foreground instead of low-contrast tinted red text
  expect(alertEl.className).toContain('text-foreground')
  expect(decodeSpy).not.toHaveBeenCalled()

  const oversizedFile = new File(['x'], 'huge.png', { type: 'image/png' })
  Object.defineProperty(oversizedFile, 'size', { value: MAX_IMPORT_IMAGE_BYTES + 1 })
  fireEvent.change(input, { target: { files: [oversizedFile] } })
  expect(screen.getByRole('alert').textContent).toBe(
    EN_PIXEL_AVATAR_STUDIO_LABELS.importErrTooLarge
  )
  expect(decodeSpy).not.toHaveBeenCalled()
})

it('converts a loaded image across quantize modes and loads resulting pixels into the editor', async () => {
  const convertSpy = vi.fn(({ gridSize, quantizeMode }) => {
    const color = quantizeMode === '8' ? '#112233' : '#dc5064'
    return Array.from({ length: gridSize }, () => Array.from({ length: gridSize }, () => color))
  })
  const confirmSpy = vi.fn()

  render(
    <PixelAvatarImageImportPanel
      gridSize={12}
      labels={EN_PIXEL_AVATAR_STUDIO_LABELS}
      decodeImageFile={async () => makeDecodedSample()}
      onConvertImageToPixels={convertSpy}
      onConfirmPixels={confirmSpy}
      onCancel={() => {}}
    />
  )

  const confirmButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.importConfirmToCanvas
  })
  expect(confirmButton).toHaveProperty('disabled', true)

  const input = screen.getByTestId('pixel-image-import-input')
  const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'hero.png', { type: 'image/png' })
  fireEvent.change(input, { target: { files: [pngFile] } })

  await waitFor(() => expect(confirmButton).toHaveProperty('disabled', false))
  expect(convertSpy).toHaveBeenCalledWith(
    expect.objectContaining({ gridSize: 12, quantizeMode: '16' })
  )

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.importQuantize8 })
  )
  expect(convertSpy).toHaveBeenLastCalledWith(
    expect.objectContaining({ gridSize: 12, quantizeMode: '8' })
  )

  fireEvent.click(confirmButton)
  expect(confirmSpy).toHaveBeenCalledTimes(1)
  expect(confirmSpy.mock.calls[0]?.[0]?.[0]?.[0]).toBe('#112233')
})

it('rejects extreme-dimension PNG headers before calling the image decoder (B6)', async () => {
  const decodeSpy = vi.fn(async () => makeDecodedSample())
  render(
    <PixelAvatarImageImportPanel
      gridSize={12}
      labels={EN_PIXEL_AVATAR_STUDIO_LABELS}
      decodeImageFile={decodeSpy}
      onConfirmPixels={() => {}}
      onCancel={() => {}}
    />
  )

  const input = screen.getByTestId('pixel-image-import-input')
  const hugeDimPng = new File([makePngHeaderBytes(12_000, 12_000)], 'bomb.png', {
    type: 'image/png'
  })
  fireEvent.change(input, { target: { files: [hugeDimPng] } })

  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      EN_PIXEL_AVATAR_STUDIO_LABELS.importErrDimensionsTooLarge
    )
  )
  expect(decodeSpy).not.toHaveBeenCalled()
})

it('invalidates stale preview while re-selecting and drops late out-of-order decodes (B10)', async () => {
  const resolvers: ((img: DecodedImportImage) => void)[] = []
  const decodeImageFile = vi.fn(
    () =>
      new Promise<DecodedImportImage>((resolve) => {
        resolvers.push(resolve)
      })
  )
  const confirmSpy = vi.fn()

  render(
    <PixelAvatarImageImportPanel
      gridSize={12}
      labels={EN_PIXEL_AVATAR_STUDIO_LABELS}
      decodeImageFile={decodeImageFile}
      onConfirmPixels={confirmSpy}
      onCancel={() => {}}
    />
  )

  const input = screen.getByTestId('pixel-image-import-input')
  const confirmButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.importConfirmToCanvas
  })
  const fileA = new File([makePngHeaderBytes(64, 64)], 'a.png', { type: 'image/png' })
  const fileB = new File([makePngHeaderBytes(64, 64)], 'b.png', { type: 'image/png' })

  // Start decode A: both choose buttons and confirm must be disabled during loading
  fireEvent.change(input, { target: { files: [fileA] } })
  await waitFor(() => expect(decodeImageFile).toHaveBeenCalledTimes(1))
  expect(screen.getByTestId('pixel-image-import-pick-button')).toHaveProperty('disabled', true)
  expect(screen.getByTestId('pixel-image-import-empty-button')).toHaveProperty('disabled', true)
  expect(confirmButton).toHaveProperty('disabled', true)

  // Trigger a second selection B before A finishes (race condition)
  fireEvent.change(input, { target: { files: [fileB] } })
  await waitFor(() => expect(decodeImageFile).toHaveBeenCalledTimes(2))

  // Resolve B FIRST (green), then resolve stale A LATE (red)
  resolvers[1]!(makeDecodedSample('b.png', [20, 200, 80]))
  await waitFor(() => expect(confirmButton).toHaveProperty('disabled', false))
  resolvers[0]!(makeDecodedSample('a.png', [220, 20, 20]))

  // Confirm must submit B's green pixel, never stale A's red pixel
  fireEvent.click(confirmButton)
  expect(confirmSpy).toHaveBeenCalledTimes(1)
  expect(confirmSpy.mock.calls[0]?.[0]?.[0]?.[0]).toBe('#14c850')

  // Re-select C after B is already loaded -> old preview B is immediately invalidated & disabled
  const fileC = new File([makePngHeaderBytes(64, 64)], 'c.png', { type: 'image/png' })
  fireEvent.change(input, { target: { files: [fileC] } })
  await waitFor(() => expect(decodeImageFile).toHaveBeenCalledTimes(3))
  expect(confirmButton).toHaveProperty('disabled', true)
})
