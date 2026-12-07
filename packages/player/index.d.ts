export interface QmlPlayerElement extends HTMLElement {}

declare global {
  interface HTMLElementTagNameMap {
    'qml-player': QmlPlayerElement;
  }
}
