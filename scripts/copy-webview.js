// Cross-platform copy of webview assets (html/css/js) into the compiled output
// directory so they can be loaded at runtime alongside the transpiled extension.
const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'src', 'webview');
const destDir = path.join(__dirname, '..', 'out', 'webview');

function copyRecursive(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const fromPath = path.join(from, entry.name);
    const toPath = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(fromPath, toPath);
    } else {
      fs.copyFileSync(fromPath, toPath);
    }
  }
}

if (!fs.existsSync(srcDir)) {
  console.error(`[copy-webview] source directory not found: ${srcDir}`);
  process.exit(1);
}

copyRecursive(srcDir, destDir);
console.log(`[copy-webview] copied webview assets to ${destDir}`);
