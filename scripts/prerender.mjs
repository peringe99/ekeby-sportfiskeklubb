import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { createSSRApp } from 'vue'
import { createPinia } from 'pinia'
import { renderToString } from '@vue/server-renderer'
import PrimeVue from 'primevue/config'
import Aura from '@primeuix/themes/aura'
import { createServer } from 'vite'

const distDirectory = resolve('dist')
const assetsDirectory = join(distDirectory, 'assets')
const routes = [
  { path: '/', componentStyle: 'HomeView' },
  { path: '/about', componentStyle: 'AboutView' },
  { path: '/news', componentStyle: 'NewsView' },
  { path: '/fangster', componentStyle: 'FishingReportsView' },
]

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function replaceMeta(html, attribute, key, content) {
  const pattern = new RegExp(`<meta\\b(?=[^>]*\\b${attribute}="${key}")[^>]*\\/?>`)
  return html.replace(pattern, `<meta ${attribute}="${key}" content="${escapeHtml(content)}" />`)
}

function renderHead(html, metadata) {
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(metadata.title)}</title>`)
  html = replaceMeta(html, 'name', 'description', metadata.description)
  html = replaceMeta(html, 'name', 'robots', metadata.robots)
  html = replaceMeta(html, 'property', 'og:title', metadata.title)
  html = replaceMeta(html, 'property', 'og:description', metadata.description)
  html = replaceMeta(html, 'property', 'og:url', metadata.canonicalUrl)
  html = replaceMeta(html, 'name', 'twitter:title', metadata.title)
  html = replaceMeta(html, 'name', 'twitter:description', metadata.description)

  const canonicalPattern = /<link\b(?=[^>]*\brel="canonical")[^>]*\/?>/
  html = html.replace(
    canonicalPattern,
    `<link rel="canonical" href="${escapeHtml(metadata.canonicalUrl)}" />`,
  )

  const schema = `<script id="organization-schema" type="application/ld+json">${JSON.stringify(metadata.organizationSchema)}</script>`
  return html.replace('</head>', `${schema}</head>`)
}

async function findAsset(prefix, extension) {
  const files = await readdir(assetsDirectory)
  const file = files.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(extension))
  if (!file) throw new Error(`Could not find built asset: ${prefix}${extension}`)
  return `/assets/${file}`
}

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
  })

  try {
    const [{ default: App }, { default: router }, { getSeoMetadata }] = await Promise.all([
      vite.ssrLoadModule('/src/App.vue'),
      vite.ssrLoadModule('/src/router/index.js'),
      vite.ssrLoadModule('/src/utils/seo.js'),
    ])
    const shell = await readFile(join(distDirectory, 'index.html'), 'utf8')
    const logoUrl = await findAsset('ekeby_logo', '.png')
    const troutUrl = await findAsset('oring', '.webp')
    const assetStyles = await readdir(assetsDirectory)

    for (const route of routes) {
      await router.push(route.path)
      await router.isReady()

      const app = createSSRApp(App)
      app.use(createPinia())
      app.use(router)
      app.use(PrimeVue, { theme: { preset: Aura } })

      let html = renderHead(shell, getSeoMetadata(router.currentRoute.value))
      const renderedApp = await renderToString(app)
      const renderedWithAssets = renderedApp
        .replaceAll('/src/assets/images/ekeby_logo.png', logoUrl)
        .replaceAll('/src/assets/images/oring.webp', troutUrl)
      html = html.replace('<div id="app"></div>', `<div id="app">${renderedWithAssets}</div>`)

      const styles = assetStyles.filter(
        (file) =>
          file.endsWith('.css') &&
          (file.startsWith(`${route.componentStyle}-`) ||
            file.startsWith('PublicNavigation-')),
      )
      const styleLinks = styles
        .map((file) => `<link rel="stylesheet" href="/assets/${file}" />`)
        .join('')
      html = html.replace('</head>', `${styleLinks}</head>`)

      const outputPath =
        route.path === '/'
          ? join(distDirectory, 'index.html')
          : join(distDirectory, route.path.slice(1), 'index.html')
      await mkdir(resolve(outputPath, '..'), { recursive: true })
      await writeFile(outputPath, html)
      console.log(`Pre-rendered ${route.path}`)
    }
  } finally {
    await vite.close()
  }
}

main().catch((error) => {
  console.error('Failed to pre-render public routes:', error)
  process.exitCode = 1
})
