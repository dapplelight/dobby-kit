"use client"

import { motion, useScroll, useSpring } from "motion/react"

/** Subtle spring-smoothed reading progress bar along the top edge. */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  })

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] origin-left bg-dobby dark:bg-[#3fe08a]"
    />
  )
}
