"""Fragile Skies: resilience analysis of the global air transport network.

Modules
-------
data        load and clean the OpenFlights airports / routes tables
regions     assign world regions to airports
network     build the directed graph and node-level metrics
resilience  what-if removals: reachability, hop distances, criticality ranking
bundling    force-directed edge bundling (Holten & van Wijk, 2009)
pipeline    command-line entry point that writes web/data/*.json
"""
__version__ = "1.0.0"
