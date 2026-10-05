#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

# ANSI escape codes for pretty logging
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}=== Cookie Session Validator Bootstrapper ===${NC}\n"

# 1. Environment configuration
if [ ! -f .env ]; then
  echo -e "${YELLOW}[1/4] .env file not found. Copying .env.example...${NC}"
  cp .env.example .env
  echo -e "${GREEN}✓ Created .env file successfully.${NC}"
else
  echo -e "${GREEN}✓ [1/4] .env configuration file exists.${NC}"
fi

# Load env variables for checks
export $(grep -v '^#' .env | xargs)

# 2. Node & npm dependencies
echo -e "${BLUE}[2/4] Verifying Node.js and dependencies...${NC}"
if ! command -v node &> /dev/null; then
  echo -e "${RED}Error: Node.js is not installed. Please install Node.js (>=20.19.0).${NC}"
  exit 1
fi
echo -e "Node version: $(node -v)"

if [ ! -d node_modules ]; then
  echo -e "${YELLOW}node_modules not found. Running npm install...${NC}"
  npm install
  echo -e "${GREEN}✓ Installed npm dependencies.${NC}"
else
  echo -e "${GREEN}✓ Node dependencies verified.${NC}"
fi

# 3. Database file
DB_PATH=${NUXT_DB_PATH:-.data/cookie-validator.sqlite}

echo -e "${BLUE}[3/4] Preparing SQLite database path (${DB_PATH})...${NC}"
mkdir -p "$(dirname "$DB_PATH")"
echo -e "${GREEN}✓ SQLite will be created automatically by the app.${NC}"

# 4. Check Rust / Cargo (Required for Tauri)
echo -e "${BLUE}[4/4] Verifying Rust installation...${NC}"
if ! command -v cargo &> /dev/null; then
  echo -e "${RED}Error: Rust/Cargo is not installed (required by Tauri).${NC}"
  echo -e "${YELLOW}Please install Rust by running:${NC}"
  echo -e "  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
  echo -e "${YELLOW}and reload your shell before running this script again.${NC}"
  exit 1
else
  echo -e "${GREEN}✓ Cargo is installed: $(cargo --version)${NC}"
fi

# Ensure server resource bundle directory exists so Tauri build script never fails on clean setups
mkdir -p .output/server && touch .output/server/.gitkeep

# Run the Tauri application in development mode
echo -e "\n${GREEN}=== Starting Tauri Desktop App ===${NC}"
echo -e "${BLUE}Running: npm run tauri:dev${NC}\n"

npm run tauri:dev
