import os
import socket


def cluster_info(request):
    """Expose Kubernetes Pod and Node identity to Django templates."""
    return {
        "pod_name": os.environ.get("POD_NAME") or socket.gethostname(),
        "node_name": os.environ.get("NODE_NAME", "docker-local"),
    }
