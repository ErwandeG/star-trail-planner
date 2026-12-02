// Construit l'APK Android : interface (electron-vite), copie dans android/ (Capacitor), puis Gradle.
// Usage : node scripts/android-build.mjs [debug|release]   (release par défaut)
// L'APK release est signé si keystore.properties existe à la racine du dépôt (voir keystore.properties.example),
// et copié dans dist/StarTrailPlannerFrance-<version>-android.apk.
import { execFileSync, execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const variant = process.argv[2] ?? 'release'
if (variant !== 'debug' && variant !== 'release') {
  console.error('Usage : node scripts/android-build.mjs [debug|release]')
  process.exit(1)
}
const windows = process.platform === 'win32'
const env = { ...process.env }
// Gradle demande un JDK récent : à défaut de JAVA_HOME, celui livré avec Android Studio.
const studioJdk = 'C:\\Program Files\\Android\\Android Studio\\jbr'
if (!env.JAVA_HOME && windows && existsSync(studioJdk)) env.JAVA_HOME = studioJdk
// SDK Android : à défaut d'ANDROID_HOME, l'emplacement par défaut d'Android Studio.
const studioSdk = join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
if (!env.ANDROID_HOME && windows && existsSync(studioSdk)) env.ANDROID_HOME = studioSdk

// Sous Windows, npx et gradlew sont des scripts : une ligne de commande complète (arguments fixes, sans
// donnée extérieure) ; ailleurs, l'exécutable directement.
const run = (cmd, args, cwd = root) =>
  windows
    ? execSync([cmd, ...args].join(' '), { cwd, env, stdio: 'inherit' })
    : execFileSync(cmd, args, { cwd, env, stdio: 'inherit' })

run('npx', ['electron-vite', 'build'])
run('npx', ['cap', 'sync', 'android'])
const task = variant === 'release' ? 'assembleRelease' : 'assembleDebug'
// Chemin complet (et entre guillemets sous Windows : le dossier du projet contient des espaces).
const gradlew = join(root, 'android', windows ? 'gradlew.bat' : 'gradlew')
run(windows ? `"${gradlew}"` : gradlew, [task, '--no-daemon'], join(root, 'android'))

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const outDir = join(root, 'android', 'app', 'build', 'outputs', 'apk', variant)
const signed = join(outDir, `app-${variant}.apk`)
const apk = existsSync(signed) ? signed : join(outDir, `app-${variant}-unsigned.apk`)
mkdirSync(join(root, 'dist'), { recursive: true })
const target = join(root, 'dist', `StarTrailPlannerFrance-${version}-android${variant === 'debug' ? '-debug' : ''}.apk`)
copyFileSync(apk, target)
console.log(`\nAPK : ${target}${apk.endsWith('-unsigned.apk') ? ' (NON SIGNÉ : keystore.properties absent)' : ''}`)
