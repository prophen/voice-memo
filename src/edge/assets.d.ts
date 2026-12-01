declare module "virtual:edge-assets" {
  const assets: Record<
    string,
    { body: string; gzip?: string; type: string; etag: string }
  >;
  export default assets;
}
