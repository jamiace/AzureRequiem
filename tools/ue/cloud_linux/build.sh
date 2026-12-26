#!/bin/bash
# build.sh <uproject>：編 AzureRequiemEditor（Linux）
unset GHCR_TOKEN; cd /opt/ue5 && Engine/Build/BatchFiles/Linux/Build.sh AzureRequiemEditor Linux Development -Project="$1" -WaitMutex
