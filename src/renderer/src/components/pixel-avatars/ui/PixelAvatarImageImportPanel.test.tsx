// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EN_PIXEL_AVATAR_STUDIO_LABELS } from './pixel-avatar-studio-labels'
import { MAX_IMPORT_IMAGE_BYTES } from './pixel-import-quantize'
import { PixelAvatarImageImportPanel, type DecodedImportImage } from './PixelAvatarImageImportPanel'

afterEach(() => {
  cleanup()
})

function makeDecodedSample(): DecodedImportImage {
  const width = 4
  const height = 4
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = 220
    rgba[i * 4 + 1] = 80
    rgba[i * 4 + 2] = 100
    rgba[i * 4 + 3] = 255
  }
  return { rgba, width, height, fileName: 'hero.png' }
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
  expect(screen.getByRole('alert').textContent).toBe(
    EN_PIXEL_AVATAR_STUDIO_LABELS.importErrSvgRejected
  )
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
