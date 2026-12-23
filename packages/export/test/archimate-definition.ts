// The constructs of the ArchiMate 3.1 Model Exchange File Format, from its XML schema
// (archimate3_Model.xsd, archimate3_View.xsd and archimate3_Diagram.xsd). The schemas are not in
// the repository: when OECM_ARCHIMATE_SCHEMAS names a directory with them, the ArchiMate export
// tests check that these lists are the schema's.

/** The concrete element types, the values of `xsi:type` on `element`. */
export const ELEMENT_TYPES = [
  ...['BusinessActor', 'BusinessRole', 'BusinessCollaboration', 'BusinessInterface'],
  ...['BusinessProcess', 'BusinessFunction', 'BusinessInteraction', 'BusinessEvent'],
  ...['BusinessService', 'BusinessObject', 'Contract', 'Representation', 'Product'],
  ...['ApplicationComponent', 'ApplicationCollaboration', 'ApplicationInterface'],
  ...['ApplicationFunction', 'ApplicationInteraction', 'ApplicationProcess', 'ApplicationEvent'],
  ...['ApplicationService', 'DataObject'],
  ...['Node', 'Device', 'SystemSoftware', 'TechnologyCollaboration', 'TechnologyInterface'],
  ...['Path', 'CommunicationNetwork', 'TechnologyFunction', 'TechnologyProcess'],
  ...['TechnologyInteraction', 'TechnologyEvent', 'TechnologyService', 'Artifact'],
  ...['Equipment', 'Facility', 'DistributionNetwork', 'Material'],
  ...['Stakeholder', 'Driver', 'Assessment', 'Goal', 'Outcome', 'Principle', 'Requirement'],
  ...['Constraint', 'Meaning', 'Value'],
  ...['Resource', 'Capability', 'CourseOfAction', 'ValueStream'],
  ...['WorkPackage', 'Deliverable', 'ImplementationEvent', 'Plateau', 'Gap'],
  ...['Grouping', 'Location', 'AndJunction', 'OrJunction'],
];

/** The relationship types, the values of `xsi:type` on `relationship`. */
export const RELATIONSHIP_TYPES = [
  ...['Composition', 'Aggregation', 'Assignment', 'Realization', 'Serving', 'Access'],
  ...['Influence', 'Triggering', 'Flow', 'Specialization', 'Association'],
];

/** The other members: elements and attributes, by the type that has them. */
export const MEMBERS: Record<string, readonly string[]> = {
  ModelType: [
    ...['model', 'name', 'documentation', 'properties', 'metadata', 'elements'],
    ...['relationships', 'organizations', 'propertyDefinitions', 'views'],
  ],
  ReferenceableType: ['identifier', 'xml:lang'],
  MetadataType: ['schema', 'schemaversion'],
  PropertyDefinitionType: ['propertyDefinition', 'type'],
  PropertyType: ['property', 'propertyDefinitionRef', 'value'],
  ElementType: ['element'],
  RelationshipType: ['relationship', 'source', 'target'],
  Access: ['accessType'],
  Influence: ['modifier'],
  Association: ['isDirected'],
  OrganizationType: ['item', 'label'],
  ViewsType: ['diagrams', 'view', 'node', 'connection', 'viewpoint', 'viewpointRef', 'style'],
  ViewConceptType: ['label', 'viewRef', 'elementRef', 'relationshipRef', 'x', 'y', 'w', 'h'],
  ConnectionType: ['sourceAttachment', 'bendpoint', 'targetAttachment'],
  StyleType: ['lineColor', 'fillColor', 'font', 'lineWidth'],
};

/** The values that the schema enumerates, by the type that has them. */
export const VALUES: Record<string, readonly string[]> = {
  AccessTypeEnum: ['Access', 'Read', 'Write', 'ReadWrite'],
  DataType: ['string', 'boolean', 'currency', 'date', 'time', 'number'],
};
