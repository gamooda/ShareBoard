# ShareBoard

A lightweight static visual board. Add text blocks and photos, arrange them freely, and share the complete board through one compressed URL.

## Features

- Freeform board with movable and resizable blocks
- Text blocks with editable content
- Image uploads converted to optimized WebP
- Image captions and enlarged image preview
- Local draft stored in the browser
- Share links encoded in the URL fragment using Deflate or LZString
- No accounts, server, database, or paid services

## Run locally

Open `index.html` through a local static server, or publish the repository with GitHub Pages.

## Data and privacy

Drafts are stored in the browser's localStorage. Shared boards are encoded into the URL hash, so the board content is not sent to the hosting server as part of the HTTP request. Uploaded images are processed in the browser.
