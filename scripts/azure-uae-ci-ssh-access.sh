#!/usr/bin/env bash
# Open or close SSH (port 22) on the Azure UAE VM's NSG for the current GitHub runner.
#
# Port 22 is otherwise allowed only from the admin IP. The Release workflow signs in to
# Azure with OIDC (an identity that can only manage this NSG), opens 22 for the runner's
# public IP for the length of the job, and always closes it again.
#
#   azure-uae-ci-ssh-access.sh open    add the rule, then wait until SSH answers
#   azure-uae-ci-ssh-access.sh close   remove every gh-release-* rule
#
# Required env for "open": AZURE_UAE_HOST, AZURE_UAE_SSH_KEY_PATH
# Optional env: AZURE_UAE_RESOURCE_GROUP (default rg-ceenaix-uae-prod),
#               AZURE_UAE_NSG (default vm-ceenaix-prod-uae-nsg)

set -euo pipefail

ACTION="${1:-}"
RG="${AZURE_UAE_RESOURCE_GROUP:-rg-ceenaix-uae-prod}"
NSG="${AZURE_UAE_NSG:-vm-ceenaix-prod-uae-nsg}"
RULE_PREFIX="gh-release-"

case "${ACTION}" in
  open)
    runner_ip="$(curl -fsS --max-time 10 https://api.ipify.org)"
    if [[ ! "${runner_ip}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "Could not determine the runner's public IPv4 address." >&2
      exit 1
    fi

    used="$(az network nsg rule list -g "${RG}" --nsg-name "${NSG}" --query "[?direction=='Inbound'].priority" -o tsv)"
    priority=200
    while grep -qx "${priority}" <<<"${used}"; do
      priority=$((priority + 1))
    done

    rule="${RULE_PREFIX}${GITHUB_RUN_ID:-local}-${GITHUB_JOB:-job}"
    echo "Allowing SSH from ${runner_ip} (rule ${rule}, priority ${priority})..."
    az network nsg rule create -g "${RG}" --nsg-name "${NSG}" -n "${rule}" \
      --priority "${priority}" --direction Inbound --access Allow --protocol Tcp \
      --source-address-prefixes "${runner_ip}/32" --destination-port-ranges 22 \
      --description "Temporary: GitHub Actions release run ${GITHUB_RUN_ID:-local}" -o none

    for attempt in $(seq 1 18); do
      if ssh -i "${AZURE_UAE_SSH_KEY_PATH}" -o BatchMode=yes -o ConnectTimeout=10 \
          -o StrictHostKeyChecking="${AZURE_UAE_SSH_STRICT_HOST_KEY_CHECKING:-accept-new}" \
          "azureuser@${AZURE_UAE_HOST}" true 2>/dev/null; then
        echo "SSH is reachable."
        exit 0
      fi
      echo "Waiting for the NSG rule to take effect (${attempt}/18)..."
      sleep 5
    done
    echo "SSH did not become reachable after the NSG rule was added." >&2
    exit 1
    ;;
  close)
    rules="$(az network nsg rule list -g "${RG}" --nsg-name "${NSG}" --query "[?starts_with(name, '${RULE_PREFIX}')].name" -o tsv)"
    for rule in ${rules}; do
      echo "Removing NSG rule ${rule}..."
      az network nsg rule delete -g "${RG}" --nsg-name "${NSG}" -n "${rule}"
    done
    ;;
  *)
    echo "Usage: $0 open|close" >&2
    exit 1
    ;;
esac
