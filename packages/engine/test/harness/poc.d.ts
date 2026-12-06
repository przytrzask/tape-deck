declare module "@poc/engine.js" {
  export interface PocInstance {
    readonly enabled: boolean;
    readonly id: string;
    readonly params: Readonly<Record<string, number>>;
    readonly uid: number;
  }

  export interface PocRenderArgs {
    readonly aux: (instance: PocInstance) => TexImageSource | null;
    readonly chain: readonly PocInstance[];
    readonly fill: boolean;
    readonly srcAspect: number;
    readonly time: number;
    readonly video: TexImageSource & { readonly readyState: number };
  }

  export class Engine {
    constructor(canvas: HTMLCanvasElement);
    render(args: PocRenderArgs): void;
    resize(width: number, height: number): void;
  }
}

declare module "@poc/effects.js" {
  export const byId: Readonly<
    Record<
      string,
      {
        readonly params: readonly {
          readonly key: string;
          readonly value: number;
        }[];
      }
    >
  >;
}
