// Scratch (research only): unminified, tree-shaken size of framer-motion import sets. Writes nothing; prints sizes.
// The repository's root, given as the first argument (it was a fixed path on the research machine).
const REPO = process.argv[2] || process.cwd()
const esbuild = require(REPO + '/node_modules/esbuild')
const sets = {
  'MotionConfig only (today)': "import { MotionConfig } from 'framer-motion'; console.log(MotionConfig)",
  'MotionConfig + LazyMotion + m': "import { MotionConfig, LazyMotion, m } from 'framer-motion'; console.log(MotionConfig, LazyMotion, m.div)",
  'MotionConfig + LazyMotion + m + AnimatePresence': "import { MotionConfig, LazyMotion, m, AnimatePresence } from 'framer-motion'; console.log(MotionConfig, LazyMotion, m.div, AnimatePresence)",
  'm only (framer-motion/m)': "import * as m from 'framer-motion/m'; console.log(m.div)",
  'domAnimation (feature pack)': "import { domAnimation } from 'framer-motion'; console.log(domAnimation)",
  'domMax (feature pack)': "import { domMax } from 'framer-motion'; console.log(domMax)",
  'motion': "import { motion } from 'framer-motion'; console.log(motion.div)",
  'motion + AnimatePresence + MotionConfig': "import { motion, AnimatePresence, MotionConfig } from 'framer-motion'; console.log(motion.div, AnimatePresence, MotionConfig)",
  'motion + AnimatePresence + LayoutGroup + Reorder': "import { motion, AnimatePresence, LayoutGroup, Reorder } from 'framer-motion'; console.log(motion.div, AnimatePresence, LayoutGroup, Reorder)",
  'AnimatePresence only': "import { AnimatePresence } from 'framer-motion'; console.log(AnimatePresence)",
  'animate (framer-motion/dom/mini, WAAPI)': "import { animate } from 'framer-motion/dom/mini'; console.log(animate)",
  'animate (framer-motion/dom)': "import { animate } from 'framer-motion/dom'; console.log(animate)",
  'useSpring + useMotionValue + useTransform': "import { useSpring, useMotionValue, useTransform } from 'framer-motion'; console.log(useSpring, useMotionValue, useTransform)",
  'spring() generator only': "import { spring } from 'framer-motion'; console.log(spring)",
  'nothing (react only baseline)': "import { createElement } from 'react'; console.log(createElement)"
}
;(async () => {
  console.log('esbuild', esbuild.version)
  for (const [name, contents] of Object.entries(sets)) {
    const row = []
    for (const minify of [false, true]) {
      const r = await esbuild.build({ stdin: { contents, resolveDir: REPO, loader: 'js' }, bundle: true, write: false, format: 'esm', platform: 'browser', treeShaking: true, minify, external: ['react', 'react-dom', 'react/jsx-runtime'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' })
      row.push(r.outputFiles[0].contents.length)
    }
    console.log(`${name.padEnd(52)} unminified ${String(row[0]).padStart(8)} B   minified ${String(row[1]).padStart(8)} B`)
  }
})().catch((e) => { console.error(String(e)); process.exit(1) })
