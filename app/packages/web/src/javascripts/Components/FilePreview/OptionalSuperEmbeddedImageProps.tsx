export type ElementFormatType = 'left' | 'center' | 'right' | 'justify' | 'start' | 'end'

export type OptionalSuperEmbeddedImageProps = {
  imageZoomLevel?: number
  setImageZoomLevel?: (zoomLevel: number) => void
  alignment?: ElementFormatType | null
  changeAlignment?: (alignment: ElementFormatType) => void
}
